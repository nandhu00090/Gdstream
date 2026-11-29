package com.gdstream

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.Layout
import android.view.View
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionParameters
import androidx.media3.common.Tracks
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.ui.SubtitleView
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

/** Presentation only. PlayerView continues to receive every native cue, including clears.
 * For eligible dialogue we replace that one cue list on its existing styled SubtitleView. */
internal class DiscSubtitlePresenter(
    val url: String, private val player: Player, private val view: SubtitleView,
    private val readWindow: (Int, Long) -> DvdSubtitleWindow?
) : Player.Listener, AutoCloseable {
    private val main = Handler(Looper.getMainLooper())
    private fun worker() = ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, LinkedBlockingQueue())
    private val decode = worker()
    private val recognition = worker()
    private val ocr = DvdSubtitleOcr()
    private var closed = false
    private var session = 0L
    private var revision = 0L
    private var ownsView = false
    private var redraw: (() -> Unit)? = null
    private var selectedPgs = pgsFormat(player.currentTracks)
    private var dvdTrack = -1
    private var delayUs = 0L
    private var windows = emptyList<DvdSubtitleWindow>()
    private var loading = false
    private var dvdSource: DvdSpu.Source? = null
    private val clockUs get() = player.currentPosition * 1000 - delayUs
    private val tick = object : Runnable {
        override fun run() {
            if (closed || dvdTrack < 0) return
            updateDvd()
            main.postDelayed(this, 60)
        }
    }
    private val layout = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> redraw?.invoke() }

    init {
        player.addListener(this)
        view.addOnLayoutChangeListener(layout)
    }

    private fun pgsFormat(tracks: Tracks): Format? {
        for (group in tracks.groups) if (group.type == C.TRACK_TYPE_TEXT) {
            for (i in 0 until group.length) if (group.isTrackSelected(i)) {
                val f = group.getTrackFormat(i)
                if ((f.codecs == MimeTypes.APPLICATION_PGS || f.sampleMimeType == MimeTypes.APPLICATION_PGS) &&
                    DiscPgsParserFactory.isEnglish(f.language) && f.selectionFlags and C.SELECTION_FLAG_FORCED == 0) return f
            }
        }
        return null
    }

    private fun retire(clear: Boolean) {
        revision++
        recognition.queue.clear()
        redraw = null
        if (clear && ownsView) view.setCues(emptyList())
        ownsView = false
    }

    private fun reset() {
        session++
        retire(true)
        decode.queue.clear()
        windows = emptyList()
        loading = false
        dvdSource = null
    }

    fun selectDvd(track: Int, delay: Long) {
        if (track == dvdTrack && delay == delayUs) return
        reset()
        dvdTrack = track
        delayUs = delay
        main.removeCallbacks(tick)
        if (track >= 0) tick.run()
    }

    override fun onTracksChanged(tracks: Tracks) {
        val next = pgsFormat(tracks)
        if (dvdTrack < 0 && selectedPgs != next) retire(true)
        selectedPgs = next
    }

    override fun onTrackSelectionParametersChanged(parameters: TrackSelectionParameters) {
        if (dvdTrack >= 0) return
        val target = parameters.overrides.values.firstOrNull { it.type == C.TRACK_TYPE_TEXT }
        if (C.TRACK_TYPE_TEXT in parameters.disabledTrackTypes || target != null &&
            target.trackIndices.none { target.mediaTrackGroup.getFormat(it) == selectedPgs }) retire(true)
    }

    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) = reset()
    override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) = reset()

    override fun onCues(cueGroup: CueGroup) {
        if (dvdTrack >= 0) {
            // Native text is disabled for the separately clocked DVD SPU. A renderer reset may
            // still deliver an empty group after the DVD bitmap has arrived.
            redraw?.invoke()
            return
        }
        retire(false) // PlayerView has already rendered this event (also handles SRT and clear).
        val cue = cueGroup.cues.singleOrNull() ?: return
        val track = pgsFormat(player.currentTracks) ?: return
        val bitmap = cue.bitmap ?: return
        val lines = when (cue.textAlignment) {
            Layout.Alignment.ALIGN_NORMAL -> 1
            Layout.Alignment.ALIGN_CENTER -> 2
            else -> return
        }
        selectedPgs = track
        val id = revision
        present(DiscDialogue(bitmap, lines), 1f, SystemClock.elapsedRealtime(), {
            revision == id && player.currentCues.cues.singleOrNull() === cue && pgsFormat(player.currentTracks) == track
        })
    }

    private fun DvdSubtitleWindow.cueAt(time: Long): DvdSpu.Cue? {
        val relative = time - startUs
        return cues.find { it.track == dvdTrack && relative in it.showUs until it.stopUs }
    }

    private fun updateDvd() {
        val now = clockUs
        val window = windows.find { now in it.startUs until it.endUs }
        val cue = window?.cueAt(now)
        if (cue?.source !== dvdSource) {
            retire(true)
            dvdSource = cue?.source
            if (cue != null) {
                val id = revision
                drawDvd(cue.source) {
                    val time = clockUs
                    id == revision && windows.find { time in it.startUs until it.endUs }?.cueAt(time)?.source === cue.source
                }
            }
        }
        if (now < 0 || loading || window != null && (window.endUs - now > 500_000 ||
                windows.any { window.endUs in it.startUs until it.endUs })) return
        val at = window?.endUs ?: now
        val track = dvdTrack
        val generation = session
        loading = true
        decode.execute {
            val next = try { readWindow(track, at) } catch (error: Exception) {
                DebugLogger.log("DVD_SUBTITLE", isoFailureDetails(error))
                null
            }
            main.post {
                if (generation == session) {
                    loading = false
                    if (next != null) windows = listOfNotNull(window, next)
                }
            }
        }
    }

    private fun drawDvd(source: DvdSpu.Source, active: () -> Boolean) {
        val start = SystemClock.elapsedRealtime()
        decode.execute {
            val image = try { DvdProxy.bitmap(source) } catch (error: Exception) {
                DebugLogger.log("DVD_SUBTITLE", isoFailureDetails(error))
                null
            } ?: return@execute
            val bitmap = Bitmap.createBitmap(image.argb, image.width, image.height, Bitmap.Config.ARGB_8888)
            val authored = Cue.Builder().setBitmap(bitmap).setPosition(image.x / 720f).setPositionAnchor(Cue.ANCHOR_TYPE_START)
                .setLine(image.y.toFloat() / source.canvasHeight, Cue.LINE_TYPE_FRACTION).setLineAnchor(Cue.ANCHOR_TYPE_START)
                .setSize(image.width / 720f).setBitmapHeight(image.height.toFloat() / source.canvasHeight).build()
            val dialogue = if (image.ordinary) DiscDialogue.from(authored) else null
            main.post {
                if (!active()) return@post
                if (dialogue != null) present(dialogue, 720f / source.canvasHeight, start, active, dvd = true)
                else display {
                    // The authored coordinates refer to the full displayed DVD plane, including
                    // anamorphic pixel scaling. Media3 computes the view bounds from display aspect.
                    val w = (view.width - view.paddingLeft - view.paddingRight).coerceAtLeast(1)
                    val h = (view.height - view.paddingTop - view.paddingBottom).coerceAtLeast(1)
                    authored.buildUpon().setPosition((authored.position * view.width - view.paddingLeft) / w)
                        .setLine((authored.line * view.height - view.paddingTop) / h, Cue.LINE_TYPE_FRACTION)
                        .setSize(authored.size * view.width / w).setBitmapHeight(authored.bitmapHeight * view.height / h).build()
                }
            }
        }
    }

    private fun display(cue: () -> Cue) {
        ownsView = true
        redraw = { view.setCues(listOf(cue())) }
        redraw?.invoke()
    }

    private fun present(dialogue: DiscDialogue, planeAspect: Float, start: Long, active: () -> Boolean, dvd: Boolean = false) {
        display {
            val pixelAspect = if (dvd && view.width > 0 && view.height > 0) view.width.toFloat() / view.height / planeAspect else 1f
            dialogue.fallback(pixelAspect, view.width - view.paddingLeft - view.paddingRight)
        }
        val deadline = start + 1000
        recognition.execute {
            if (SystemClock.elapsedRealtime() >= deadline) return@execute
            val text = try { ocr.recognizeDialogue(dialogue) } catch (error: Exception) {
                DebugLogger.log("DISC_SUBTITLE_OCR", isoFailureDetails(error))
                null
            } ?: return@execute
            main.post {
                if (SystemClock.elapsedRealtime() < deadline && active()) display { Cue.Builder().setText(text).build() }
            }
        }
    }

    override fun close() {
        closed = true
        player.removeListener(this)
        view.removeOnLayoutChangeListener(layout)
        main.removeCallbacks(tick)
        reset()
        decode.shutdown()
        recognition.execute { ocr.close() }
        recognition.shutdown()
    }
}

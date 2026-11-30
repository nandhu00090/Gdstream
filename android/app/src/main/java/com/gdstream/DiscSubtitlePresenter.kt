package com.gdstream

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.text.Layout
import android.view.View
import androidx.core.view.OneShotPreDrawListener
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.TrackSelectionParameters
import androidx.media3.common.Tracks
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.ui.SubtitleView
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

/** Presentation only. PlayerView continues to receive every native cue, including clears.
 * For eligible dialogue we replace that one cue list on its existing styled SubtitleView. */
internal class DiscSubtitlePresenter(
    val url: String, private val player: Player, private val view: SubtitleView,
    private val ocr: DvdSubtitleOcr = DvdSubtitleOcr(),
    private val recognition: ExecutorService = Executors.newSingleThreadExecutor(),
    private val dvdBitmap: (DvdSpu.Source) -> DvdSpu.Bitmap? = DvdProxy::bitmap,
    private val readWindow: (Int, Long) -> DvdSubtitleWindow?
) : Player.Listener, AutoCloseable {
    private val main = Handler(Looper.getMainLooper())
    private fun worker() = ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, LinkedBlockingQueue())
    private val windowReader = worker()
    private val decode = worker()
    private data class DvdFrame(val authored: Cue?, val dialogue: DiscDialogue?) {
        fun recycle() { (dialogue?.bitmap ?: authored?.bitmap)?.recycle() }
    }
    private fun <K : Any, F : Any> lookahead(limit: Int, format: String, time: () -> Long,
                                                   keepFrame: Boolean = true, releaseScratch: (F) -> Unit = {}, dialogue: (F) -> DiscDialogue?) =
        DiscCueLookahead<K, F>(limit, recognition, { main.post(it) }, time, { frame ->
            try { dialogue(frame)?.let(ocr::recognizeDialogue) } catch (error: Exception) {
                DebugLogger.log("DISC_SUBTITLE_OCR", isoFailureDetails(error))
                null
            }
        }, keepFrame, releaseScratch) { _, startUs, status ->
            if (!closed) decode.execute { DebugLogger.log("DISC_SUBTITLE_OCR", "format=$format timeUs=$startUs preparation=$status") }
        }

    private val dvdPreparation = lookahead<DvdSpu.Source, DvdFrame>(4, "DVD", { clockUs }, releaseScratch = DvdFrame::recycle) { it.dialogue }
    val bufferedPgs = BufferedPgsDialogues(lookahead<BufferedPgsDialogues.Key, DiscDialogue>(
        96, "PGS", { player.currentPosition * 1000 }, keepFrame = false, releaseScratch = { it.bitmap.recycle() }) { it })
    private var visiblePgs: BufferedPgsDialogues.Key? = null
    private var closed = false
    private var session = 0L
    private var revision = 0L
    private var ownsView = false
    private var redraw: (() -> Unit)? = null
    private var chosen: List<Cue>? = null
    private var beforeDraw: OneShotPreDrawListener? = null
    private var selectedPgs = pgsFormat(player.currentTracks)
    private var dvdTrack = -1
    private var delayUs = 0L
    private var windows = emptyList<DvdSubtitleWindow>()
    private var windowStatus: String? = null
    private var loading = false
    private var dvdSource: DvdSpu.Source? = null
    private val clockUs get() = player.currentPosition * 1000 - delayUs
    private var nextBoundaryUs = Long.MAX_VALUE
    private val tick = object : Runnable {
        override fun run() {
            if (closed || dvdTrack < 0) return
            updateDvd()
            val delayMs = if (player.isPlaying && nextBoundaryUs != Long.MAX_VALUE) {
                kotlin.math.ceil((nextBoundaryUs - clockUs) / (1000.0 * player.playbackParameters.speed)).toLong()
            } else 60L
            main.postDelayed(this, delayMs.coerceIn(1, 60))
        }
    }
    private val layout = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> redraw?.invoke() }

    init {
        player.addListener(this)
        view.addOnLayoutChangeListener(layout)
        bufferedPgs.select(selectedPgs?.id?.substringAfterLast(':'), player.currentPosition * 1000)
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

    private fun retire(clear: Boolean, reason: String = "cue") {
        revision++
        visiblePgs = null
        beforeDraw?.removeListener()
        beforeDraw = null
        chosen = null
        redraw = null
        if (clear && ownsView) {
            view.setCues(emptyList())
            if (dvdTrack >= 0) DebugLogger.log("DVD_SUBTITLE_CLEAR", "track=$dvdTrack timeUs=$clockUs reason=$reason")
        }
        ownsView = false
    }

    private fun reset(reason: String) {
        session++
        retire(true, reason)
        windowStatus = null
        windowReader.queue.clear()
        decode.queue.clear()
        dvdPreparation.clear()
        bufferedPgs.clear()
        if (!closed) bufferedPgs.select(selectedPgs?.id?.substringAfterLast(':'), player.currentPosition * 1000)
        windows = emptyList()
        loading = false
        dvdSource = null
    }

    fun selectDvd(track: Int, delay: Long) {
        if (track == dvdTrack && delay == delayUs) return
        reset(if (track < 0) "off" else "selection")
        dvdTrack = track
        delayUs = delay
        refreshDvdClock()
    }

    override fun onTracksChanged(tracks: Tracks) {
        val next = pgsFormat(tracks)
        if (dvdTrack < 0 && selectedPgs != next) retire(true)
        if (selectedPgs != null && selectedPgs != next) bufferedPgs.clear()
        if (selectedPgs != next) bufferedPgs.select(next?.id?.substringAfterLast(':'), player.currentPosition * 1000)
        selectedPgs = next
    }

    override fun onTrackSelectionParametersChanged(parameters: TrackSelectionParameters) {
        if (dvdTrack >= 0) return
        val target = parameters.overrides.values.firstOrNull { it.type == C.TRACK_TYPE_TEXT }
        if (C.TRACK_TYPE_TEXT in parameters.disabledTrackTypes || target != null &&
            target.trackIndices.none { target.mediaTrackGroup.getFormat(it) == selectedPgs }) {
            retire(true)
            selectedPgs = null
            bufferedPgs.clear()
        }
    }

    private fun refreshDvdClock() {
        main.removeCallbacks(tick)
        if (dvdTrack >= 0) tick.run()
    }

    override fun onIsPlayingChanged(isPlaying: Boolean) = refreshDvdClock()
    override fun onPlaybackParametersChanged(parameters: PlaybackParameters) = refreshDvdClock()
    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
        reset("discontinuity/$reason")
        refreshDvdClock()
    }
    override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
        bufferedPgs.clear()
        reset("media")
    }

    override fun onCues(cueGroup: CueGroup) {
        if (dvdTrack >= 0) {
            // Native text is disabled for the separately clocked DVD SPU. A renderer reset may
            // still deliver an empty group after the DVD bitmap has arrived.
            restoreChosenBeforeDraw()
            return
        }
        // PlayerView sets its raw list synchronously on this same main-looper dispatch.
        // SubtitleView invalidates its canvas; it cannot draw between the two listeners.
        val cue = cueGroup.cues.singleOrNull()
        val track = pgsFormat(player.currentTracks)
        val bitmap = cue?.bitmap
        if (track?.id == null || bitmap == null) {
            retire(false)
            return
        }
        val key = BufferedPgsDialogues.Key(checkNotNull(track.id).substringAfterLast(':'), cueGroup.presentationTimeUs, cue.zIndex)
        val lines = when (cue.textAlignment) {
            Layout.Alignment.ALIGN_NORMAL -> 1
            Layout.Alignment.ALIGN_CENTER -> 2
            else -> {
                retire(false)
                DebugLogger.log("PGS_SUBTITLE_RENDER", "path=authored timeUs=${key.timeUs} bitmap=${bitmap.width}x${bitmap.height}")
                return
            }
        }
        if (visiblePgs == key) {
            restoreChosenBeforeDraw()
            return
        }
        retire(false)
        visiblePgs = key
        val dialogue = DiscDialogue(bitmap, lines)
        present(dialogue, 1f, key.timeUs, bufferedPgs.take(key))
        protectFirstFrame()
    }

    private fun updateDvd() {
        val now = clockUs
        val window = windows.find { now in it.startUs until it.endUs }
        val cue = window?.cueAt(dvdTrack, now)
        nextBoundaryUs = window?.endUs ?: Long.MAX_VALUE
        if (cue?.source !== dvdSource) {
            retire(true)
            dvdSource = cue?.source
            if (cue != null) {
                val id = revision
                val startUs = window.startUs + cue.showUs
                val choice = dvdPreparation.take(cue.source)
                if (choice.frame != null) showDvd(cue.source, choice.frame, startUs, choice.text)
                else decode.execute {
                    val frame = decodeDvd(cue.source) ?: return@execute
                    main.post {
                        val time = clockUs
                        if (revision == id && windows.find { time in it.startUs until it.endUs }
                                ?.cueAt(dvdTrack, time)?.source === cue.source) showDvd(cue.source, frame, startUs, null)
                        else frame.recycle()
                    }
                }
            }
        }
        var upcoming = 0
        for (w in windows) for (c in w.cues) {
            if (c.track != dvdTrack || w.endUs <= now) continue
            val start = w.startUs + c.showUs
            if (c.source === dvdSource) {
                if (c.stopUs < w.endUs - w.startUs) nextBoundaryUs = minOf(nextBoundaryUs, w.startUs + c.stopUs)
            } else if (start > now) {
                nextBoundaryUs = minOf(nextBoundaryUs, start)
                if (upcoming++ < 4) dvdPreparation.offer(c.source, start) { decodeDvd(c.source) }
            }
        }
        if (now < 0 || loading || window != null && (window.endUs - now > 500_000 ||
                windows.any { window.endUs in it.startUs until it.endUs })) return
        val at = window?.endUs ?: now
        val track = dvdTrack
        val generation = session
        loading = true
        windowReader.execute {
            val lookup = try { Result.success(readWindow(track, at)) } catch (error: Exception) { Result.failure(error) }
            val next = lookup.getOrNull()
            main.post {
                if (generation == session) {
                    loading = false
                    val status = when {
                        lookup.isFailure -> "error"
                        next == null -> "waiting"
                        next.cues.none { it.track == track } -> "empty"
                        else -> "cues"
                    }
                    if (status != windowStatus) {
                        windowStatus = status
                        val detail = lookup.exceptionOrNull()?.let(::isoFailureDetails).orEmpty()
                        DebugLogger.log("DVD_SUBTITLE_WINDOW", "track=$track queryUs=$at status=$status startUs=${next?.startUs} endUs=${next?.endUs} $detail")
                    }
                    if (next != null) {
                        windows = listOfNotNull(window, next)
                        refreshDvdClock()
                    }
                }
            }
        }
    }

    private fun decodeDvd(source: DvdSpu.Source): DvdFrame? = try {
        dvdBitmap(source)?.let { image ->
            val bitmap = Bitmap.createBitmap(image.argb, image.width, image.height, Bitmap.Config.ARGB_8888)
            val authored = Cue.Builder().setBitmap(bitmap).setPosition(image.x / 720f).setPositionAnchor(Cue.ANCHOR_TYPE_START)
                .setLine(image.y.toFloat() / source.canvasHeight, Cue.LINE_TYPE_FRACTION).setLineAnchor(Cue.ANCHOR_TYPE_START)
                .setSize(image.width / 720f).setBitmapHeight(image.height.toFloat() / source.canvasHeight).build()
            val dialogue = if (image.ordinary) DiscDialogue.from(authored) else null
            if (dialogue != null && dialogue.bitmap !== bitmap) bitmap.recycle()
            DvdFrame(authored.takeIf { dialogue == null }, dialogue)
        }
    } catch (error: Exception) {
        DebugLogger.log("DVD_SUBTITLE_BITMAP", isoFailureDetails(error))
        null
    }

    private fun showDvd(source: DvdSpu.Source, frame: DvdFrame, startUs: Long, text: String?) {
        view.visibility = View.VISIBLE
        if (frame.dialogue != null) {
            if (text != null) frame.dialogue.bitmap.recycle()
            present(frame.dialogue, 720f / source.canvasHeight, startUs, text, dvd = true)
        }
        else {
            val authored = checkNotNull(frame.authored)
            DebugLogger.log("DVD_SUBTITLE_RENDER", "path=authored track=$dvdTrack timeUs=$startUs")
            display {
                val w = (view.width - view.paddingLeft - view.paddingRight).coerceAtLeast(1)
                val h = (view.height - view.paddingTop - view.paddingBottom).coerceAtLeast(1)
                authored.buildUpon().setPosition((authored.position * view.width - view.paddingLeft) / w)
                    .setLine((authored.line * view.height - view.paddingTop) / h, Cue.LINE_TYPE_FRACTION)
                    .setSize(authored.size * view.width / w).setBitmapHeight(authored.bitmapHeight * view.height / h).build()
            }
        }
    }

    private fun display(cue: () -> Cue) {
        ownsView = true
        redraw = {
            chosen = listOf(cue())
            view.setCues(chosen)
        }
        redraw?.invoke()
    }

    private fun restoreChosenBeforeDraw() {
        chosen?.let {
            view.setCues(it)
            protectFirstFrame()
        }
    }

    // A reattached PlayerView may register its listener last. Reapply the SAME list at
    // the first traversal in either order, before CanvasSubtitleOutput paints any pixels.
    private fun protectFirstFrame() {
        beforeDraw?.removeListener()
        beforeDraw = OneShotPreDrawListener.add(view) {
            beforeDraw = null
            chosen?.let(view::setCues)
        }
    }

    private fun present(dialogue: DiscDialogue, planeAspect: Float, timeUs: Long, text: String?, dvd: Boolean = false) {
        val tag = if (dvd) "DVD_SUBTITLE_RENDER" else "PGS_SUBTITLE_RENDER"
        if (text != null) {
            val cue = Cue.Builder().setText(text).build()
            display { cue }
            DebugLogger.log(tag, "path=text timeUs=$timeUs lines=${dialogue.lines}")
            return
        }
        var reported = false
        display {
            val pixelAspect = if (dvd && view.width > 0 && view.height > 0) view.width.toFloat() / view.height / planeAspect else 1f
            val available = view.width - view.paddingLeft - view.paddingRight
            dialogue.fallback(pixelAspect, available) { w, h ->
                if (!closed && !reported) {
                    reported = true
                    val geometry = "lines=${dialogue.lines} crop=${dialogue.bitmap.width}x${dialogue.bitmap.height} available=$available drawn=${w.toInt()}x${h.toInt()}"
                    decode.execute { DebugLogger.log(tag, "path=bitmap timeUs=$timeUs $geometry") }
                }
            }
        }
    }

    fun trimMemory() {
        dvdPreparation.clear()
        bufferedPgs.clear()
        bufferedPgs.select(selectedPgs?.id?.substringAfterLast(':'), player.currentPosition * 1000)
    }

    override fun close() {
        closed = true
        player.removeListener(this)
        view.removeOnLayoutChangeListener(layout)
        main.removeCallbacks(tick)
        reset("detach")
        bufferedPgs.close()
        windowReader.shutdown()
        decode.shutdown()
        recognition.execute { ocr.close() }
        recognition.shutdown()
    }
}

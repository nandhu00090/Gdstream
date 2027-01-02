package com.gdstream

import android.os.Handler
import android.os.Process
import android.os.SystemClock
import android.view.View
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.Timeline
import androidx.media3.exoplayer.ExoPlayer
import org.json.JSONObject
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors

internal object CaptionTap {
    @Volatile var active: CaptionWorker? = null
    fun forSink(owner: Any?, external: Boolean): CaptionPcm? {
        val current = active ?: return null
        return if (current.owner === owner && current.external == external && current.fallback && !current.closed) current.pcm else null
    }
}

internal class LiveCaptions(private val context: ReactApplicationContext) : Player.Listener {
    private val models by lazy {
        CaptionModels(File(context.noBackupFilesDir, "tinyasr"), fallback = {
            context.assets.open("tinyasr/models.json").bufferedReader().use { it.readText() }
        })
    }
    // Serialize voice model access with installs, pruning and clear.
    private val io = Executors.newSingleThreadExecutor { task ->
        Thread(null, task, "TinyASR files and voice", 4L * 1024 * 1024)
    }
    private val inference = Executors.newSingleThreadExecutor { task ->
        Thread(null, task, "TinyASR", 4L * 1024 * 1024)
    }
    private val engine = CaptionEngine()
    val voice = VoiceSearch(context, io, engine, { models }) { closed || clearing }
    private var clearing = false
    private var closed = false
    @Volatile private var download: CaptionDownload? = null
    private var owner: View? = null
    private var player: ExoPlayer? = null
    private var sidecar: ExoPlayer? = null
    private var clock: ExoPlayer? = null
    private var buffer: CaptionBuffer? = null
    private var timeline = CaptionTimeline()
    private var shown: CaptionCue? = null
    private var nextStatsMs = 0L
    private val period = Timeline.Period()
    private val handler = Handler(context.mainLooper)
    private val tick = Runnable { present() }
    private var audio: Any? = null
    private var language = ""
    private var contextHints = CaptionContext()
    private var external = false
    private var token = ""

    private fun emit(name: String, id: String, body: String) {
        if (context.hasActiveReactInstance()) context
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(name, Arguments.createMap().apply { putString("id", id); putString("body", body) })
    }

    fun cancel() { download?.cancel() }

    fun manage(action: String, code: String, id: String, promise: Promise) {
        if (closed || clearing) {
            promise.reject("CAPTION_BUSY", "Caption storage is unavailable.")
            return
        }
        cancel()
        val task = CaptionDownload()
        download = task
        // Invalidate callbacks on the UI thread before queueing the barrier.
        // Wait for native teardown on IO only, never on the playback thread.
        val barrier = if (action == "clear") {
            clearing = true
            voice.cancel()
            language = ""
            stop()
            inference.submit { engine.close() }
        } else null
        io.execute {
            try {
                if (barrier != null) {
                    barrier.get()
                    models.clear()
                }
                task.checkActive()
                val catalog = models.list(action == "refresh", task)
                if (action == "install") models.install(code, task) { received, total ->
                    emit("CAPTION_PROGRESS", id, "[$received,$total]")
                }
                task.checkActive()
                if (action == "install") UiThreadUtil.runOnUiThread {
                    if (!closed && !clearing) {
                        val worker = CaptionTap.active
                        val changed = worker != null && worker.owner === owner &&
                            worker.selection != runCatching { models.selection(language) }.getOrNull()
                        if (changed) stop(evict = true)
                        // Queue reclamation behind any previous model open/reset.
                        inference.execute {
                            if (!io.isShutdown) runCatching { io.execute { models.prune() } }
                        }
                        if (changed) update()
                    }
                }
                val rows = Arguments.createArray()
                for (key in catalog.keys) {
                    if (key == VAD) continue
                    val locale = Locale.forLanguageTag(key.substringBefore('-'))
                    rows.pushMap(Arguments.createMap().apply {
                        putString("code", key)
                        putString("name", locale.getDisplayLanguage(Locale.ENGLISH))
                        putString("iso3", runCatching { locale.isO3Language }.getOrDefault(""))
                        putBoolean("ready", models.ready(key))
                        putBoolean("update", models.updating(key))
                    })
                }
                promise.resolve(rows)
            } catch (failure: Throwable) {
                if (failure is LinkageError) {
                    UiThreadUtil.runOnUiThread {
                        if (!closed && language.isNotEmpty()) fail()
                    }
                    promise.reject("CAPTION_UNAVAILABLE", "Captions unavailable on this device.", failure)
                } else {
                    promise.reject("CAPTION_PACK", "Could not prepare caption files.", failure)
                }
            } finally {
                if (barrier != null) UiThreadUtil.runOnUiThread { clearing = false }
            }
        }
    }

    // Player callbacks and selections run on the application looper.
    fun bind(source: ExoPlayer, view: View) {
        if (view.getTag(com.facebook.react.R.id.view_tag_native_id) != "onyx-caption-player") return
        player?.let { release(it) }
        player = source
        owner = view
        attach()
    }

    fun release(source: Player) {
        if (source !== player) return
        clock?.removeListener(this)
        clock = null
        sidecar = null
        stop(evict = true)
        owner = null
        player = null
        audio = null
    }

    fun select(code: String, sidecar: Boolean, id: String, hints: CaptionContext) {
        if (closed || clearing || (code.isEmpty() && id != token)) return
        stop(evict = true)
        contextHints = hints
        language = code
        external = sidecar
        token = id
        attach()
    }

    fun setSidecar(source: ExoPlayer, audioPlayer: ExoPlayer?) {
        if (player !== source) return
        sidecar = audioPlayer
        if (external) attach()
    }

    private fun attach() {
        val source = if (external) sidecar else player
        if (clock !== source) {
            clock?.removeListener(this)
            stop()
            audio = null
            clock = source
            source?.addListener(this)
        }
        update()
    }

    override fun onTracksChanged(tracks: Tracks) {
        val group = tracks.groups.firstOrNull { it.type == C.TRACK_TYPE_AUDIO && it.isSelected }
        val selected = group?.let { g ->
            (0 until g.length).firstOrNull { g.isTrackSelected(it) }?.let { g.getTrackFormat(it) }
        }
        if (audio != selected) {
            audio = selected
            reset()
        }
    }

    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
        reset()
    }

    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = update()
    override fun onPlaybackStateChanged(playbackState: Int) = update()
    override fun onPlaybackSuppressionReasonChanged(playbackSuppressionReason: Int) = update()

    private fun reset() {
        stop()
        update()
    }

    private fun clear() {
        timeline = CaptionTimeline()
        if (shown != null) emit("CAPTION_EVENTS", token, "null")
        shown = null
    }

    private fun fail() {
        stop(evict = true)
        language = ""
        emit("CAPTION_EVENTS", token, "error")
    }

    private fun stop(evict: Boolean = false) {
        CaptionTap.active?.takeIf { it.owner === owner }?.let {
            it.closed = true
            CaptionTap.active = null
        }
        if (evict) inference.execute { runCatching { engine.close() } }
        buffer?.stop()
        buffer = null
        handler.removeCallbacks(tick)
        clear()
    }

    // Use the actual playing clock (including sidecar drift correction), never JS
    // progress events or wall time. Resample at boundaries and during rebuffering.
    private fun present() {
        val source = clock ?: return
        val tap = buffer ?: return
        handler.removeCallbacks(tick)
        val position = source.currentPosition
        val media = source.currentTimeline
        if (!media.isEmpty) tap.periodUs = media.getPeriod(source.currentPeriodIndex, period).positionInWindowUs
        tap.positionUs = position * 1000L
        tap.atEnd = source.duration > 0 && source.bufferedPosition >= source.duration
        if (!tap.healthy(position, source.isPlaying)) {
            fail()
            return
        }
        val cue = timeline.at(position)
        val now = SystemClock.elapsedRealtime()
        if (now >= nextStatsMs) {
            nextStatsMs = now + 10_000
            val worker = CaptionTap.active
            if (worker != null && DebugLogger.isEnabled()) {
                val lead = worker.decodedMs?.minus(position) ?: 0L
                DebugLogger.logDeferred("TINYASR_STATS",
                    "model=${worker.selection.id} biasedTerms=${worker.hints.terms} " +
                    "mix=${worker.mix} leadMs=$lead bufferMs=${source.bufferedPosition - position} " +
                    "finalized=${timeline.finalized} late=${timeline.late} dropped=${timeline.dropped} " +
                    "gaps=${worker.gaps} fallback=${worker.fallback}")
            }
        }
        if (shown != cue) {
            shown = cue
            val body = cue?.let { JSONObject().put("startMs", it.startMs).put("endMs", it.endMs)
                .put("text", it.text).toString() }
            emit("CAPTION_EVENTS", token, body ?: "null")
        }
        val next = timeline.nextBoundaryMs(position)
        val delay = if (source.isPlaying && next != null)
            ((next - position) / source.playbackParameters.speed.toDouble()).toLong().coerceIn(5L, 100L)
        else 100L
        handler.postDelayed(tick, delay)
    }

    private fun update() {
        val source = clock ?: return
        val view = owner ?: return
        if (language.isEmpty() || clearing || closed) return
        if (!source.playWhenReady || source.playbackState == Player.STATE_IDLE ||
            source.playbackState == Player.STATE_ENDED ||
            source.playbackSuppressionReason != Player.PLAYBACK_SUPPRESSION_REASON_NONE) {
            stop(evict = source.playbackState == Player.STATE_ENDED)
            return
        }
        if (CaptionTap.active != null) return
        val selection = runCatching { models.selection(language) }.getOrNull()
        if (selection == null) return fail()
        lateinit var worker: CaptionWorker
        worker = CaptionWorker(view, external, selection, contextHints) { cues, live ->
            UiThreadUtil.runOnUiThread {
                if (CaptionTap.active === worker) {
                    if (cues.isEmpty()) timeline.flushLive()
                    else timeline.add(cues, source.currentPosition, live)
                    present()
                }
            }
        }
        CaptionTap.active = worker
        nextStatsMs = SystemClock.elapsedRealtime() + 5000
        buffer = CaptionBuffer(source, worker)
        present()
        buffer?.start()
        inference.execute {
            try {
                Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
                worker.run(engine)
            } catch (failure: Throwable) {
                runCatching { engine.close() }
                UiThreadUtil.runOnUiThread {
                    if (CaptionTap.active === worker) fail()
                }
            }
        }
    }

    fun close() {
        if (closed) return
        closed = true
        voice.close()
        cancel()
        player?.let { release(it) }
        io.shutdown()
        inference.shutdown()
    }
}

package com.gdstream

import android.os.Process
import android.view.View
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.Tracks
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
        return if (current.owner === owner && current.external == external && !current.ending) current.pcm else null
    }
}

internal class LiveCaptions(private val context: ReactApplicationContext) : Player.Listener {
    private val models = CaptionModels(File(context.noBackupFilesDir, "tinyasr"))
    private val io = Executors.newSingleThreadExecutor()
    private val inference = Executors.newSingleThreadExecutor { task ->
        Thread(null, task, "TinyASR", 4L * 1024 * 1024)
    }
    @Volatile private var download: CaptionDownload? = null
    private var owner: View? = null
    private var player: Player? = null
    private var audio: Any? = null
    private var language = ""
    private var external = false
    private var token = ""

    private fun emit(name: String, id: String, body: String) {
        if (context.hasActiveReactInstance()) context
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(name, Arguments.createMap().apply { putString("id", id); putString("body", body) })
    }

    fun cancel() { download?.cancel() }

    fun manage(action: String, code: String, id: String, promise: Promise) {
        cancel()
        val task = CaptionDownload()
        download = task
        io.execute {
            try {
                task.checkActive()
                if (action == "clear") models.clear()
                val catalog = models.list(action == "refresh", task)
                if (action == "install") models.install(code, task) { received, total ->
                    emit("CAPTION_PROGRESS", id, "[$received,$total]")
                }
                task.checkActive()
                val rows = Arguments.createArray()
                for (key in catalog.keys) {
                    if (key == VAD) continue
                    val locale = Locale.forLanguageTag(key.substringBefore('-'))
                    rows.pushMap(Arguments.createMap().apply {
                        putString("code", key)
                        putString("name", locale.getDisplayLanguage(Locale.ENGLISH))
                        putString("iso3", runCatching { locale.isO3Language }.getOrDefault(""))
                        putBoolean("ready", models.files(key).all { it.isFile })
                    })
                }
                promise.resolve(rows)
            } catch (e: Exception) {
                promise.reject("CAPTION_PACK", "Could not prepare caption files.", e)
            }
        }
    }

    // Player callbacks and selections run on the application looper.
    fun bind(source: Player, view: View) {
        if (view.getTag(com.facebook.react.R.id.view_tag_native_id) != "onyx-caption-player") return
        player?.let { release(it) }
        player = source
        owner = view
        source.addListener(this)
        update()
    }

    fun release(source: Player) {
        if (source !== player) return
        source.removeListener(this)
        stop()
        owner = null
        player = null
        audio = null
    }

    fun select(code: String, sidecar: Boolean, id: String) {
        stop()
        language = code
        external = sidecar
        token = id
        update()
    }

    override fun onTracksChanged(tracks: Tracks) {
        if (external) return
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
        CaptionTap.active?.pcm?.epoch?.incrementAndGet()
        if (language.isNotEmpty()) emit("CAPTION_EVENTS", token, "[]")
    }

    private fun stop() {
        CaptionTap.active?.closed = true
        CaptionTap.active = null
        if (language.isNotEmpty()) emit("CAPTION_EVENTS", token, "[]")
    }

    private fun update() {
        val source = player ?: return
        val view = owner ?: return
        if (language.isEmpty()) return
        if (source.playbackState == Player.STATE_ENDED) {
            CaptionTap.active?.ending = true
            return
        }
        if (!source.playWhenReady || source.playbackState == Player.STATE_IDLE ||
            source.playbackSuppressionReason != Player.PLAYBACK_SUPPRESSION_REASON_NONE) {
            stop()
            return
        }
        if (CaptionTap.active?.ending == true) stop()
        if (CaptionTap.active != null) return
        val id = token
        val files = runCatching { models.files(language) }.getOrNull()
        if (files == null) {
            language = ""
            emit("CAPTION_EVENTS", id, "error")
            return
        }
        lateinit var worker: CaptionWorker
        worker = CaptionWorker(view, external, files, language) { epoch, json ->
            UiThreadUtil.runOnUiThread {
                if (CaptionTap.active === worker && epoch == worker.pcm.epoch.get())
                    emit("CAPTION_EVENTS", id, json)
            }
        }
        CaptionTap.active = worker
        inference.execute {
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
            try {
                worker.run()
            } catch (e: Exception) {
                UiThreadUtil.runOnUiThread {
                    if (CaptionTap.active === worker) {
                        stop()
                        language = ""
                        emit("CAPTION_EVENTS", id, "error")
                    }
                }
            }
        }
    }

    fun close() {
        cancel()
        player?.let { release(it) }
        io.shutdown()
        inference.shutdown()
    }
}

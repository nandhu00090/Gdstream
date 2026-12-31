package com.gdstream

import android.os.Handler
import android.os.HandlerThread
import android.view.SurfaceHolder
import android.view.SurfaceView
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event

internal data class MpvSource(val uri: String, val startMs: Double)
internal data class MpvTrack(val type: String?, val value: String?)
internal data class MpvControls(
    val paused: Boolean = false, val rate: Double = 1.0, val volume: Double = 1.0,
    val audio: MpvTrack? = null, val text: MpvTrack? = null, val cover: Boolean = false,
    val width: Int = 0, val height: Int = 0, val interval: Int = 500, val subtitleSize: Double = 20.0
)

// Props and grants belong to the UI thread. Media calls (including teardown) belong
// to a single playback looper. An old player cannot emit into its replacement.
internal class MpvVideoView(private val react: ThemedReactContext) : SurfaceView(react), SurfaceHolder.Callback {
    private val thread = HandlerThread("OnyxMpv").apply { start() }
    private val worker = Handler(thread.looper)
    private val main = Handler(react.mainLooper)
    private var lease: AutoCloseable? = null
    private var running: MpvSource? = null
    private var lastPosition = 0.0
    private var available = false
    private var dropped = false
    @Volatile private var session: MpvSession? = null
    var controls = MpvControls()
    var source: MpvSource? = null
    var profile5Hint = false

    init {
        holder.addCallback(this)
        isFocusable = false
    }

    override fun surfaceCreated(holder: SurfaceHolder) = Unit
    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        controls = controls.copy(width = width, height = height)
        available = width > 0 && height > 0 && holder.surface.isValid
        reconcile()
    }
    override fun surfaceDestroyed(holder: SurfaceHolder) {
        available = false
        releaseSession()
    }
    override fun onDetachedFromWindow() {
        available = false
        releaseSession()
        super.onDetachedFromWindow()
    }

    fun reconcile() {
        if (dropped) return
        val next = source
        if (running != next) {
            releaseSession()
            running = next
            lastPosition = (next?.startMs ?: 0.0) / 1000
        }
        if (next == null || !available) return
        val settings = controls
        session?.let { player ->
            if (player.requested != settings) {
                player.requested = settings
                worker.post { if (session === player) player.update(settings) }
            }
            return
        }
        if (ArchiveProxyStreams.streamId(next.uri) != null) {
            lease = react.getNativeModule(SecurityVaultModule::class.java)?.bindPlayback(next.uri)
            if (lease == null) {
                emit("onError", mpvError("Archive session expired. Reopen the title."))
                return
            }
        }
        val position = lastPosition
        val surface = holder.surface
        val player = MpvSession(react.applicationContext, worker, settings, profile5Hint) { sender, event, data ->
            main.post {
                if (session === sender) {
                    if (event == "onProgress") lastPosition = data.getDouble("currentTime")
                    emit(event, data)
                    if (event == "onError" || event == "onEnd") stop()
                }
            }
        }
        session = player
        emit("onLoadStart", Arguments.createMap())
        worker.post { if (session === player) player.open(surface, next.uri, position) }
    }

    fun seek(seconds: Double) {
        if (!seconds.isFinite()) return
        lastPosition = seconds.coerceAtLeast(0.0)
        val target = lastPosition
        val player = session ?: return
        worker.post { if (session === player) player.seek(target) }
    }

    fun stop() {
        source = null
        running = null
        releaseSession()
    }

    private fun releaseSession() {
        val retired = session
        session = null
        keepScreenOn = false
        lease?.close()
        lease = null
        if (retired != null) worker.post { retired.close() }
    }

    fun drop() {
        dropped = true
        holder.removeCallback(this)
        stop()
        thread.quitSafely()
    }

    private fun emit(name: String, payload: WritableMap) {
        keepScreenOn = !controls.paused && session != null
        UIManagerHelper.getEventDispatcherForReactTag(react, id)?.dispatchEvent(
            PlayerEvent(UIManagerHelper.getSurfaceId(react), id, name, payload))
    }

    private class PlayerEvent(surface: Int, tag: Int, val name: String, val payload: WritableMap) :
        Event<PlayerEvent>(surface, tag) {
        override fun getEventName() = "topMpv" + name.drop(2)
        override fun getEventData() = payload
        override fun canCoalesce() = name == "onProgress"
    }
}

internal class MpvVideoViewManager : SimpleViewManager<MpvVideoView>() {
    override fun getName() = "MpvVideoView"
    override fun createViewInstance(context: ThemedReactContext) = MpvVideoView(context)
    @ReactProp(name = "source") fun source(view: MpvVideoView, source: ReadableMap?) {
        view.source = source?.let { map ->
            val uri = map.getString("uri")?.takeIf { it.isNotBlank() } ?: return@let null
            val start = if (map.hasKey("startPosition") && !map.isNull("startPosition")) map.getDouble("startPosition") else 0.0
            MpvSource(uri, start)
        }
    }
    @ReactProp(name = "profile5Hint")
    fun profile5Hint(view: MpvVideoView, value: Boolean) { view.profile5Hint = value }
    @ReactProp(name = "paused") fun pause(v: MpvVideoView, value: Boolean) { v.controls = v.controls.copy(paused = value) }
    @ReactProp(name = "rate", defaultDouble = 1.0)
    fun rate(v: MpvVideoView, value: Double) { v.controls = v.controls.copy(rate = value) }
    @ReactProp(name = "volume", defaultDouble = 1.0)
    fun volume(v: MpvVideoView, value: Double) { v.controls = v.controls.copy(volume = value) }
    @ReactProp(name = "resizeMode")
    fun resize(v: MpvVideoView, mode: String?) { v.controls = v.controls.copy(cover = mode == "cover") }
    @ReactProp(name = "progressUpdateInterval", defaultInt = 500)
    fun interval(v: MpvVideoView, ms: Int) { v.controls = v.controls.copy(interval = ms.coerceIn(80, 2000)) }
    @ReactProp(name = "subtitleSize", defaultDouble = 20.0)
    fun subtitleSize(v: MpvVideoView, size: Double) { v.controls = v.controls.copy(subtitleSize = size) }

    private fun track(map: ReadableMap?) = map?.let {
        MpvTrack(it.getString("type"), if (it.hasKey("value")) it.getString("value") else null)
    }
    @ReactProp(name = "selectedAudioTrack")
    fun audio(v: MpvVideoView, map: ReadableMap?) { v.controls = v.controls.copy(audio = track(map)) }
    @ReactProp(name = "selectedTextTrack")
    fun text(v: MpvVideoView, map: ReadableMap?) { v.controls = v.controls.copy(text = track(map)) }

    override fun onAfterUpdateTransaction(view: MpvVideoView) {
        super.onAfterUpdateTransaction(view)
        view.reconcile()
    }
    override fun receiveCommand(view: MpvVideoView, commandId: String, args: ReadableArray?) {
        when (commandId) {
            "seek" -> if (args != null && args.size() > 0) view.seek(args.getDouble(0))
            "stop" -> view.stop()
        }
    }
    override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
        listOf("onLoadStart", "onLoad", "onProgress", "onBuffer", "onReadyForDisplay", "onAudioTracks",
            "onTextTracks", "onEnd", "onError").associate { "topMpv" + it.drop(2) to mapOf("registrationName" to it) }
    override fun onDropViewInstance(view: MpvVideoView) {
        view.drop()
        super.onDropViewInstance(view)
    }
}

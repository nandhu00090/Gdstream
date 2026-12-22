package com.gdstream

import android.content.Context
import android.graphics.Color
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event

internal data class TrailerSource(val video: String, val audio: String?, val headers: Map<String, String>)

internal class OnyxTrailerPlayerView(context: Context) : FrameLayout(context) {
    private val picture = PlayerView(context).apply {
        useController = false
        setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER)
        setShutterBackgroundColor(Color.TRANSPARENT)
        setKeepContentOnPlayerReset(true)
        isFocusable = false
    }
    private var player: ExoPlayer? = null
    var firstFrame: () -> Unit = {}
    var emit: (String, WritableMap) -> Unit = { _, _ -> }
    var videoUrl = ""
    var audioUrl: String? = null
    var headers = emptyMap<String, String>()
    var paused = false
        set(value) {
            field = value
            player?.playWhenReady = !value && windowVisibility == View.VISIBLE
        }
    val position get() = player?.currentPosition?.coerceAtLeast(0L) ?: 0L
    val ended get() = player?.playbackState == Player.STATE_ENDED
    val duration get() = player?.duration?.coerceAtLeast(0L) ?: 0L
    private var source: TrailerSource? = null

    init { addView(picture, LayoutParams(-1, -1, Gravity.CENTER)) }

    fun cover(fill: Boolean) {
        picture.resizeMode = if (fill) AspectRatioFrameLayout.RESIZE_MODE_ZOOM else AspectRatioFrameLayout.RESIZE_MODE_FIT
    }

    fun seek(ms: Long) { player?.seekTo(ms.coerceAtLeast(0L)) }

    private val progress = object : Runnable {
        override fun run() {
            val p = player ?: return
            emit("onProgress", Arguments.createMap().apply {
                putDouble("currentTime", position / 1000.0)
                putDouble("bufferedTime", p.bufferedPosition.coerceAtLeast(0L) / 1000.0)
            })
            if (p.isPlaying) postDelayed(this, 400L)
        }
    }

    fun applySource(next: TrailerSource, startMs: Long = position) {
        if (next == source) return
        if (next.video.isBlank()) { release(); return }
        source = next
        val p = player ?: ExoPlayer.Builder(context).build().also { exo ->
            player = exo
            picture.player = exo
            exo.addListener(object : Player.Listener {
                override fun onRenderedFirstFrame() = firstFrame()
                private fun loaded() {
                    emit("onLoad", Arguments.createMap().apply {
                        putDouble("duration", duration / 1000.0)
                        putInt("videoWidth", exo.videoSize.width)
                        putInt("videoHeight", exo.videoSize.height)
                    })
                }
                override fun onVideoSizeChanged(videoSize: VideoSize) = loaded()
                override fun onPlaybackStateChanged(state: Int) {
                    emit("onBuffer", Arguments.createMap().apply { putBoolean("isBuffering", state == Player.STATE_BUFFERING) })
                    if (state == Player.STATE_READY) loaded()
                    if (state == Player.STATE_ENDED) emit("onEnd", Arguments.createMap())
                }
                override fun onIsPlayingChanged(isPlaying: Boolean) {
                    removeCallbacks(progress)
                    post(progress)
                }
                override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
                    removeCallbacks(progress)
                    post(progress)
                }
                override fun onPlayerError(error: PlaybackException) {
                    emit("onError", Arguments.createMap().apply {
                        putString("code", error.errorCodeName)
                        putString("message", error.message)
                    })
                }
            })
        }
        val http = DefaultHttpDataSource.Factory().setDefaultRequestProperties(next.headers)
        next.headers["User-Agent"]?.let { http.setUserAgent(it) }
        val factory = ProgressiveMediaSource.Factory(http)
        val video = factory.createMediaSource(MediaItem.fromUri(next.video))
        val tracks = next.audio?.let { MergingMediaSource(video, factory.createMediaSource(MediaItem.fromUri(it))) } ?: video
        p.setMediaSource(tracks, startMs.coerceAtLeast(0L))
        p.playWhenReady = !paused && windowVisibility == View.VISIBLE
        p.prepare()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        player?.playWhenReady = visibility == View.VISIBLE && !paused
    }

    fun release() {
        removeCallbacks(progress)
        picture.player?.clearVideoSurface()
        picture.player = null
        player?.release()
        player = null
        source = null
    }
}

internal class OnyxTrailerPlayerManager : SimpleViewManager<OnyxTrailerPlayerView>() {
    override fun getName() = "OnyxTrailerPlayerView"
    override fun createViewInstance(context: ThemedReactContext) = OnyxTrailerPlayerView(context).also { view ->
        view.emit = { name, payload ->
            val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(context, view.id)
            dispatcher?.dispatchEvent(TrailerEvent(UIManagerHelper.getSurfaceId(context), view.id, name, payload))
        }
    }
    @ReactProp(name = "videoUrl") fun video(v: OnyxTrailerPlayerView, uri: String?) { v.videoUrl = uri.orEmpty() }
    @ReactProp(name = "audioUrl") fun audio(v: OnyxTrailerPlayerView, uri: String?) { v.audioUrl = uri }
    @ReactProp(name = "headers") fun headers(v: OnyxTrailerPlayerView, value: ReadableMap?) {
        v.headers = value?.toHashMap()?.mapValues { it.value.toString() } ?: emptyMap()
    }
    @ReactProp(name = "paused") fun paused(v: OnyxTrailerPlayerView, paused: Boolean) { v.paused = paused }
    @ReactProp(name = "resizeMode") fun resize(v: OnyxTrailerPlayerView, mode: String?) { v.cover(mode == "cover") }
    override fun onAfterUpdateTransaction(view: OnyxTrailerPlayerView) {
        super.onAfterUpdateTransaction(view)
        view.applySource(TrailerSource(view.videoUrl, view.audioUrl, view.headers))
    }
    override fun receiveCommand(view: OnyxTrailerPlayerView, commandId: String, args: ReadableArray?) {
        if (commandId == "seekTo" && args != null && args.size() > 0) view.seek((args.getDouble(0) * 1000).toLong())
    }
    override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
        listOf("onLoad", "onProgress", "onBuffer", "onEnd", "onError").associate { "topTrailer" + it.drop(2) to mapOf("registrationName" to it) }
    override fun onDropViewInstance(view: OnyxTrailerPlayerView) {
        view.release()
        super.onDropViewInstance(view)
    }
    private class TrailerEvent(surface: Int, tag: Int, val name: String, val payload: WritableMap) :
        Event<TrailerEvent>(surface, tag) {
        override fun getEventName() = "topTrailer" + name.drop(2)
        override fun getEventData() = payload
        override fun canCoalesce() = name == "onProgress"
    }
}

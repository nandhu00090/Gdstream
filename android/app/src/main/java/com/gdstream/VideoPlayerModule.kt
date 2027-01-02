package com.gdstream

import android.app.ActivityManager
import android.app.PictureInPictureParams
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.StrictMode
import android.provider.MediaStore
import android.provider.Settings
import android.util.Rational
import android.view.View
import android.view.ViewGroup
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Tracks
import androidx.media3.common.util.Util
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.text.DefaultSubtitleParserFactory
import androidx.media3.extractor.ts.PsExtractor
import com.facebook.react.uimanager.util.ReactFindViewUtil
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.modules.network.OkHttpClientProvider
import okhttp3.Call
import okhttp3.Interceptor
import okhttp3.Response
import org.json.JSONObject
import java.io.File
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit

class VideoPlayerModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    private val captions = LiveCaptions(reactContext)

    @ReactMethod
    fun voiceSearchReady(promise: Promise) {
        UiThreadUtil.runOnUiThread { captions.voice.ready(promise) }
    }

    @ReactMethod
    fun startVoiceSearch(id: String, titles: String, promise: Promise) {
        UiThreadUtil.runOnUiThread { captions.voice.start(id, titles, promise) }
    }

    @ReactMethod
    fun stopVoiceSearch(id: String, discard: Boolean) {
        UiThreadUtil.runOnUiThread { captions.voice.stop(id, discard) }
    }

    @ReactMethod
    fun captionModels(action: String, code: String, id: String, promise: Promise) {
        UiThreadUtil.runOnUiThread { captions.manage(action, code, id, promise) }
    }

    @ReactMethod
    fun cancelCaptionDownload() {
        UiThreadUtil.runOnUiThread { captions.cancel() }
    }

    @ReactMethod
    fun setLiveCaptions(language: String, external: Boolean, token: String,
                        characters: String, actors: String, titles: String) {
        val hints = CaptionContext(characters, actors, titles)
        UiThreadUtil.runOnUiThread { captions.select(language, external, token, hints) }
    }

    override fun invalidate() {
        if (instance === this) instance = null
        UiThreadUtil.runOnUiThread { captions.close() }
        super.invalidate()
    }

    private val watchHistoryFile: File
        get() = File(reactApplicationContext.filesDir, "gdstream_watch_history_v1.json")

    init {
        instance = this
    }

    companion object {
        @Volatile
        private var instance: VideoPlayerModule? = null

        private class DiscLifetime(private val player: ExoPlayer, private val lease: AutoCloseable) :
            AnalyticsListener, AutoCloseable {
            override fun close() {
                if (!discLifetimes.remove(player, this)) return
                player.removeAnalyticsListener(this)
                lease.close()
            }
            // Media3 owns the audio-priority playback looper. Keep its diagnostics
            // off disk and capture buffered time to distinguish decoder and source starvation.
            override fun onAudioUnderrun(eventTime: AnalyticsListener.EventTime, bufferSize: Int,
                                         bufferSizeMs: Long, elapsedSinceLastFeedMs: Long) {
                DebugLogger.logDeferred("ISO_AUDIO_UNDERRUN",
                    "bufferMs=$bufferSizeMs feedGapMs=$elapsedSinceLastFeedMs bufferedMs=${eventTime.totalBufferedDurationMs}")
            }
            override fun onPlayerReleased(eventTime: AnalyticsListener.EventTime) = close()
            override fun onPlaybackStateChanged(eventTime: AnalyticsListener.EventTime, state: Int) {
                if (state == androidx.media3.common.Player.STATE_IDLE && player.playbackState == state && player.playerError == null) close()
            }
        }
        private val discLifetimes = java.util.IdentityHashMap<ExoPlayer, DiscLifetime>()
        private val audioSources = java.util.IdentityHashMap<ExoPlayer, PlayerExternalAudio>()

        @androidx.annotation.Keep
        @JvmStatic
        fun bindAudioPlayer(rawPlayer: Any, context: android.content.Context, type: String?, value: String?, owner: Any) {
            val player = rawPlayer as ExoPlayer
            instance?.captions?.bind(player, owner as View)
            audioSources.remove(player)?.close()
            val app = context.applicationContext
            val session = PlayerExternalAudio(player, {
                val renderers = object : DefaultRenderersFactory(app) {
                    override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean) =
                        OnyxGainAudioProcessor.createSink(context, enableAudioTrackPlaybackParams, true, owner)
                }
                    .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
                    .setEnableDecoderFallback(true)
                ExoPlayer.Builder(app, renderers).setLooper(player.applicationLooper).build().apply {
                    trackSelectionParameters = trackSelectionParameters.buildUpon()
                        .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, true)
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                        .build()
                }
            }, { uri ->
                ProgressiveMediaSource.Factory(
                    DefaultDataSource.Factory(app), ExternalAudioExtractors())
                    .createMediaSource(MediaItem.fromUri(uri))
            }, { path ->
                instance?.reactApplicationContext?.takeIf { it.hasActiveReactInstance() }
                    ?.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    ?.emit("EXTERNAL_AUDIO_FALLBACK", path)
            })
            session.onPlayerChanged = { instance?.captions?.setSidecar(player, it) }
            audioSources[player] = session
            session.select(type, value)
        }

        @androidx.annotation.Keep
        @JvmStatic
        fun releasePlayerResources(rawPlayer: Any?) {
            val player = rawPlayer as? ExoPlayer ?: return
            instance?.captions?.release(player)
            player.removeAnalyticsListener(VideoFormatDiagnostics)
            try { audioSources.remove(player)?.close() }
            finally { discLifetimes[player]?.close() }
        }

        // Accessed on the player's application (main) looper, including React selection updates.
        private var discSubtitles: DiscSubtitlePresenter? = null
        internal fun trimSubtitleMemory() { discSubtitles?.trimMemory() }
        private data class DvdSelection(val url: String, val track: Int, val delayUs: Long)
        private var dvdSelection: DvdSelection? = null

        @JvmField
        @Volatile
        var preferredHdrMode: String = "hdr"

        @Volatile private var hdrCapabilities: DeviceHdrCapabilities? = null

        @Volatile
        private var currentVolume: PlaybackVolume? = null

        private val playbackCalls = PlaybackCalls()
        private val directClient by lazy {
            OkHttpClientProvider.getOkHttpClient().newBuilder()
                .connectTimeout(25, TimeUnit.SECONDS).readTimeout(25, TimeUnit.SECONDS)
                .retryOnConnectionFailure(false)
                .addInterceptor(DirectMediaRetryInterceptor())
                .addNetworkInterceptor { chain ->
                    val response = chain.proceed(chain.request())
                    // Let Media3 schedule 503s, including Retry-After: 0, on its load budget.
                    if (response.code == 503 && response.header("Retry-After")?.toLongOrNull() == 0L)
                        response.newBuilder().removeHeader("Retry-After").build() else response
                }
                .build()
        }

        // Called on the existing preparation executor before React mounts the video view.
        // Never touch a Player, surface or Activity on this thread.
        internal fun preparePlayback(url: String) {
            if (SecurityVaultModule.isIsoStream(url)) {
                if (Uri.parse(url).videoExtension in setOf("ts", "m2ts")) {
                    DebugLogger.log("ISO_FFMPEG_READY", "available=${androidx.media3.decoder.ffmpeg.FfmpegLibrary.isAvailable()} dtsHd=${androidx.media3.decoder.ffmpeg.FfmpegLibrary.supportsFormat(androidx.media3.common.MimeTypes.AUDIO_DTS_HD)} version=${androidx.media3.decoder.ffmpeg.FfmpegLibrary.getVersion()}")
                }
            } else if (url.startsWith("https://", ignoreCase = true)) {
                directClient // Initialize the transport without making a request.
            }
        }

        @androidx.annotation.Keep
        @JvmStatic
        fun audioTrackCatalog(rawPlayer: Any): java.util.ArrayList<com.brentvatne.common.api.Track> {
            val player = rawPlayer as androidx.media3.exoplayer.ExoPlayer
            return AudioTrackCatalog.list(player.currentTracks)
        }

        @androidx.annotation.Keep
        @JvmStatic
        fun selectAudioTrackFromCatalog(rawPlayer: Any, type: String?, value: String?, preserveDefault: Boolean): Boolean = try {
            audioSources[rawPlayer]?.select(type, value) == true ||
                AudioTrackCatalog.select(rawPlayer as androidx.media3.exoplayer.ExoPlayer, type, value, preserveDefault)
        } catch (error: RuntimeException) {
            DebugLogger.log("ISO_AUDIO_SWITCH", "value=$value ${isoFailureDetails(error)}")
            true
        }

        @androidx.annotation.Keep
        @JvmStatic
        fun textTrackCatalog(rawPlayer: Any) =
            AudioTrackCatalog.list((rawPlayer as androidx.media3.exoplayer.ExoPlayer).currentTracks, C.TRACK_TYPE_TEXT)

        @androidx.annotation.Keep
        @JvmStatic
        fun selectTextTrackFromCatalog(rawPlayer: Any, type: String?, value: String?): Boolean = try {
            AudioTrackCatalog.select(rawPlayer as androidx.media3.exoplayer.ExoPlayer, type, value,
                preserveDefault = false, trackType = C.TRACK_TYPE_TEXT)
        } catch (error: RuntimeException) {
            DebugLogger.log("ISO_SUBTITLE_SELECT", "value=$value ${isoFailureDetails(error)}")
            true
        }

        @androidx.annotation.Keep
        @JvmStatic
        @JvmOverloads
        fun archiveHttp(url: String, headers: Map<String, String>, retryCount: Int, startPositionMs: Long = 0):
            android.util.Pair<DataSource.Factory, LoadErrorHandlingPolicy>? {
            if (!SecurityVaultModule.isIsoStream(url)) {
                val uri = Uri.parse(url)
                if (uri.scheme !in listOf("http", "https") ||
                    Util.inferContentType(uri) != C.CONTENT_TYPE_OTHER) return null
                if (ArchiveProxyStreams.streamId(url) != null) {
                    val proxy = DefaultHttpDataSource.Factory().setReadTimeoutMs(25_000)
                        .setUserAgent("GDStream").setDefaultRequestProperties(headers)
                    return android.util.Pair(proxy, DirectMediaLoadPolicy())
                }
                val http = OkHttpDataSource.Factory(playbackCalls.factory(url, directClient)).setDefaultRequestProperties(headers)
                if (headers.keys.none { it.equals("User-Agent", true) }) http.setUserAgent("GDStream")
                // Workers can expose a movie under an opaque ID or a signed download.aspx path.
                val extension = uri.lastPathSegment.orEmpty().substringAfterLast('.', "").lowercase()
                val policy = when (extension) {
                    "mkv", "mp4", "m4v", "", "aspx" -> DirectHttpLoadPolicy()
                    else -> DirectMediaLoadPolicy()
                }
                return android.util.Pair(http, policy)
            }
            val http = DefaultHttpDataSource.Factory().setConnectTimeoutMs(25_000).setReadTimeoutMs(25_000)
                .setUserAgent("GDStream").setDefaultRequestProperties(headers)
            val indexedTs = Uri.parse(url).videoExtension in setOf("m2ts", "ts") &&
                SecurityVaultModule.bluRayProfile(url)?.let { it.pcrIndex == null && it.durationUs > 0 && it.points.size >= 2 } == true
            val resume = discResumeMap(url, startPositionMs) != null
            val owner = ArchiveProxyStreams.playerLease(url)
            val renewal = WorkerAccess.session.takeIf {
                owner != null && SecurityVaultModule.archiveEntry(url)?.archiveUrl?.let(WorkerAccess::isWorker) == true
            }
            val source = DataSource.Factory {
                val network = http.createDataSource()
                val ranges = if (indexedTs || resume) BluRaySeekDataSource(network, owner ?: { true }, renewal) else network
                if (resume) DiscResumeDataSource(ranges) else ranges
            }
            val retry = object : DefaultLoadErrorHandlingPolicy(retryCount) {
                override fun getRetryDelayMsFor(info: LoadErrorHandlingPolicy.LoadErrorInfo): Long =
                    if (info.exception is BluRaySeekException || info.exception is BluRaySeekCancelled ||
                        (info.exception as? HttpDataSource.InvalidResponseCodeException)?.responseCode in setOf(404, 429, 503) ||
                        super.getRetryDelayMsFor(info) == C.TIME_UNSET) C.TIME_UNSET else 150L
            }
            return android.util.Pair(source, retry)
        }

        @androidx.annotation.Keep
        @JvmStatic
        fun bluRayLoadControl(url: String?, allocator: androidx.media3.exoplayer.upstream.DefaultAllocator):
            androidx.media3.exoplayer.LoadControl? {
            val entry = url?.let(SecurityVaultModule::archiveEntry) ?: return null
            if (!entry.isBdavM2ts || entry.standalone || entry.archiveFormat != "ISO") return null
            return BluRayBufferBudget.create(allocator, Runtime.getRuntime().maxMemory())
        }

        @androidx.annotation.Keep
        @JvmStatic
        @JvmOverloads
        fun archiveExtractors(url: String?, startPositionMs: Long = 0, audioPolicy: Any? = null): ExtractorsFactory {
            if (url == null) return DefaultExtractorsFactory()
            if (!SecurityVaultModule.isIsoStream(url)) return HybridMatroskaExtractors(
                preferredHdrMode == "hdr" || preferredHdrMode in setOf("sdr", "auto") &&
                    hdrCapabilities?.let { !it.dv && (it.hdr10 || it.hdr10Plus) } == true) {
                instance?.reactApplicationContext?.takeIf { it.hasActiveReactInstance() }
                    ?.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    ?.emit("MKV_HDR10_BASE_LAYER", url)
            }
            val regular = isoExtractors(Uri.parse(url), SecurityVaultModule.bluRayProfile(url), preferredHdrMode == "dv",
                discSubtitles?.takeIf { it.url == url }?.bufferedPgs, audioPolicy as? IsoAudioClockGuard)
            val map = discResumeMap(url, startPositionMs) ?: return regular
            val point = map.getSeekPoints(startPositionMs * 1000).first
            return ExtractorsFactory {
                val extractor = if (map is DvdTitleSeekMap) IndexedDvdExtractor(map) else regular.createExtractors().single()
                arrayOf(DiscResumeExtractor(extractor, point, startPositionMs * 1000))
            }
        }

        private fun discResumeMap(url: String, startPositionMs: Long): SeekMap? {
            if (startPositionMs <= 0) return null
            val entry = SecurityVaultModule.archiveEntry(url) ?: return null
            val map = when (Uri.parse(url).videoExtension) {
                "ts", "m2ts" -> entry.bluRay?.takeIf { it.pcrIndex == null && it.durationUs > 0 && it.points.size >= 2 }
                    ?.let(::BluRaySeekMap)
                "vob" -> entry.dvdPlaylist.takeIf { it.isNotEmpty() }?.let { DvdTitleSeekMap(it, entry.dvdStartsUs) }
                else -> null
            }
            return map?.takeIf { it.getSeekPoints(startPositionMs * 1000).first.position > 0 }
        }

        @androidx.annotation.Keep
        @JvmStatic
        fun attachDiscSubtitles(rawPlayer: Any, rawView: Any?, url: String?): AutoCloseable? {
            val player = rawPlayer as? androidx.media3.common.Player ?: return null
            val view = rawView as? androidx.media3.ui.SubtitleView ?: return null
            val viewport = PlayerSubtitleBinding(player, view)
            if (url == null || !SecurityVaultModule.isIsoStream(url)) return viewport
            val presenter = DiscSubtitlePresenter(url, player, view) { track, timeUs ->
                val vault = checkNotNull(instance?.reactApplicationContext?.getNativeModule(SecurityVaultModule::class.java)) {
                    "DVD subtitle window reader could not resolve SecurityVault"
                }
                vault.builtInDvdWindow(url, track, timeUs)
            }
            discSubtitles = presenter
            if (Uri.parse(url).lastPathSegment?.let { it.endsWith(".vob", true) || it == "dvd.m3u8" } == true)
                DebugLogger.log("DVD_SUBTITLE_ATTACH", "pendingTrack=${dvdSelection?.takeIf { it.url == url }?.track}")
            dvdSelection?.takeIf { it.url == url }?.let { presenter.selectDvd(it.track, it.delayUs) }
            return AutoCloseable {
                if (discSubtitles === presenter) discSubtitles = null
                try { presenter.close() } finally { viewport.close() }
            }
        }

        @androidx.annotation.Keep
        @JvmStatic
        fun attachArchivePlayer(rawPlayer: Any, url: String?): AutoCloseable? {
            val player = rawPlayer as? androidx.media3.exoplayer.ExoPlayer ?: return null
            // The same stateless listener can follow successive sources on this player.
            player.removeAnalyticsListener(VideoFormatDiagnostics)
            player.addAnalyticsListener(VideoFormatDiagnostics)
            // Bind the replacement first. Closing an old lease cannot revoke its successor.
            val lease = url?.takeIf { ArchiveProxyStreams.streamId(it) != null }?.let {
                instance?.reactApplicationContext?.getNativeModule(SecurityVaultModule::class.java)?.bindPlayback(it)
            }
            discLifetimes[player]?.close()
            if (url == null || ArchiveProxyStreams.streamId(url) == null) return null
            if (lease != null) {
                val listener = DiscLifetime(player, lease)
                discLifetimes[player] = listener
                player.addAnalyticsListener(listener)
            }
            if (!SecurityVaultModule.isIsoStream(url)) return null
            when (Uri.parse(url).videoExtension) {
                "vob" -> {
                    val listener = DvdDiagnostics {
                        instance?.reactApplicationContext?.takeIf { it.hasActiveReactInstance() }
                            ?.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                            ?.emit("DVD_MPEG2_UNSUPPORTED", url)
                    }
                    player.addAnalyticsListener(listener)
                    return AutoCloseable { player.removeAnalyticsListener(listener) }
                }
                "m2ts", "ts" -> Unit
                else -> return null
            }
            // Run once before prepare, never per PCM write. Media3 normally supplies
            // an audio-priority looper. Restore it on devices that reset thread nice.
            val playback = player.playbackLooper
            if (playback !== android.os.Looper.getMainLooper()) android.os.Handler(playback).post {
                try {
                    if (android.os.Process.getThreadPriority(android.os.Process.myTid()) > android.os.Process.THREAD_PRIORITY_AUDIO) {
                        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO)
                    }
                } catch (_: RuntimeException) { /* Respect the device's scheduler policy. */ }
            }
            return IsoAudioClockGuard(player) {
                instance?.reactApplicationContext?.takeIf { it.hasActiveReactInstance() }
                    ?.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    ?.emit("ISO_AUDIO_FALLBACK", url)
            }
        }

        @androidx.annotation.Keep
        @JvmStatic
        fun recoverArchiveAudio(controller: Any?, error: Any): Boolean {
            val failure = error as? androidx.media3.common.PlaybackException ?: return false
            if (generateSequence<Throwable>(failure) { it.cause }.take(8).any { it is BluRaySeekCancelled }) return true
            return (controller as? IsoAudioClockGuard)?.recover(failure) ?: false
        }

        fun sendKeyEvent(keyCode: Int, action: Int) {
            val module = instance ?: return
            val context = module.reactApplicationContext
            if (context.hasActiveReactInstance()) {
                val params = Arguments.createMap().apply {
                    putInt("keyCode", keyCode)
                    putInt("action", action)
                }
                context
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("onTVRemoteKey", params)
            }
        }
    }

    override fun getName(): String = "VideoPlayerManager"

    // RNV queues setSource(undefined) on the UI looper. Acknowledge that clear
    // before JS resolves the next source. Cancel blocked HTTP reads off the UI thread.
    @ReactMethod
    fun finishPlaybackHandoff(url: String, promise: Promise) {
        UiThreadUtil.runOnUiThread {
            reactApplicationContext.runOnNativeModulesQueueThread {
                playbackCalls.cancel(url)
                promise.resolve(true)
            }
        }
    }

    override fun getConstants(): Map<String, Any> {
        val memory = reactApplicationContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        return mapOf("supportsLiveCaptions" to (android.os.Process.is64Bit() && Build.SUPPORTED_64_BIT_ABIS.contains("arm64-v8a")),
            "useShortPlaybackBuffer" to (memory.isLowRamDevice || Runtime.getRuntime().maxMemory() <= (256L shl 20)))
    }

    @ReactMethod
    fun setPlayerWindowActive(active: Boolean) {
        UiThreadUtil.runOnUiThread { (reactApplicationContext.currentActivity as? MainActivity)?.playerWindow(active) }
    }

    @ReactMethod
    fun setDvdDialogue(url: String, track: Int, delaySeconds: Double) {
        UiThreadUtil.runOnUiThread {
            val delayUs = (delaySeconds * 1_000_000).toLong()
            if (track >= 0) dvdSelection = DvdSelection(url, track, delayUs)
            else if (dvdSelection?.url == url) dvdSelection = null
            val presenter = discSubtitles?.takeIf { it.url == url }
            DebugLogger.log("DVD_SUBTITLE_SELECT", "track=$track attached=${presenter != null} delayUs=$delayUs")
            presenter?.selectDvd(track, delayUs)
        }
    }

    @Synchronized
    private fun readHistoryJson(): JSONObject {
        return try {
            if (watchHistoryFile.exists()) JSONObject(watchHistoryFile.readText()) else JSONObject()
        } catch (_: Exception) {
            JSONObject()
        }
    }

    @Synchronized
    private fun writeHistoryJson(json: JSONObject) {
        try {
            watchHistoryFile.writeText(json.toString())
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun saveWatchProgress(fileName: String, positionSec: Double, durationSec: Double, promise: Promise) {
        try {
            val root = readHistoryJson()
            if (positionSec <= 3.0 || (durationSec > 0.0 && positionSec >= durationSec * 0.95)) {
                root.remove(fileName)
            } else {
                val existing = root.optJSONObject(fileName) ?: JSONObject()
                existing.put("time", positionSec)
                if (durationSec > 0.0) {
                    existing.put("dur", durationSec)
                }
                existing.put("updatedAt", System.currentTimeMillis())
                root.put(fileName, existing)
            }
            writeHistoryJson(root)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun removeWatchProgress(fileName: String, promise: Promise) {
        try {
            val root = readHistoryJson()
            root.remove(fileName)
            writeHistoryJson(root)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun getAllWatchProgress(promise: Promise) {
        try {
            val root = readHistoryJson()
            val timesMap = Arguments.createMap()
            val dursMap = Arguments.createMap()
            val keys = root.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val item = root.optJSONObject(k) ?: continue
                val t = item.optDouble("time", 0.0)
                val d = item.optDouble("dur", 0.0)
                if (t > 3.0) timesMap.putDouble(k, t)
                if (d > 0.0) dursMap.putDouble(k, d)
            }
            val result = Arguments.createMap().apply {
                putMap("times", timesMap)
                putMap("durations", dursMap)
            }
            promise.resolve(result)
        } catch (e: Exception) {
            val empty = Arguments.createMap().apply {
                putMap("times", Arguments.createMap())
                putMap("durations", Arguments.createMap())
            }
            promise.resolve(empty)
        }
    }

    @ReactMethod
    fun setPreferredHdrMode(mode: String, promise: Promise) {
        preferredHdrMode = mode.lowercase()
        promise.resolve(preferredHdrMode)
    }

    @ReactMethod
    fun enterPiP(promise: Promise) {
        UiThreadUtil.runOnUiThread {
            try {
                val activity = reactApplicationContext.currentActivity
                if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val params = PictureInPictureParams.Builder()
                        .setAspectRatio(Rational(16, 9))
                        .build()
                    val entered = activity.enterPictureInPictureMode(params)
                    promise.resolve(entered)
                } else {
                    promise.resolve(false)
                }
            } catch (e: Exception) {
                promise.resolve(false)
            }
        }
    }

    @ReactMethod
    fun getRecentDebugLog(promise: Promise) {
        try { promise.resolve(DebugLogger.recent()) }
        catch (error: java.io.IOException) { promise.reject("DEBUG_LOG_READ", error) }
    }

    @ReactMethod
    fun getDeviceHdrCapabilities(promise: Promise) {
        val capabilities = DeviceHdrCapabilities.probe(reactApplicationContext)
        hdrCapabilities = capabilities
        promise.resolve(capabilities.toMap())
    }

    private fun resolvePlayableUri(urlOrPath: String): Uri {
        if (urlOrPath.startsWith("/") || urlOrPath.startsWith("file://")) {
            val cleanPath = urlOrPath.removePrefix("file://")
            val file = File(cleanPath)
            try {
                val projection = arrayOf(MediaStore.Video.Media._ID)
                val selection = "${MediaStore.Video.Media.DATA} = ?"
                val selectionArgs = arrayOf(file.absolutePath)
                reactApplicationContext.contentResolver.query(
                    MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                    projection,
                    selection,
                    selectionArgs,
                    null
                )?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val id = cursor.getLong(0)
                        return ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id)
                    }
                }
            } catch (_: Exception) {}

            val builder = StrictMode.VmPolicy.Builder()
            StrictMode.setVmPolicy(builder.build())
            return Uri.fromFile(file)
        }
        return Uri.parse(urlOrPath)
    }

    @ReactMethod
    fun playVideo(url: String, chooserTitle: String, promise: Promise) = launchVideo(url, chooserTitle, promise)

    @ReactMethod
    fun playVideoInVlc(url: String, promise: Promise) = launchVideo(url, null, promise)

    private val externalLaunch = ExternalLaunch()
    @ReactMethod
    fun cancelExternalLaunch() { externalLaunch.next() }

    private fun launchVideo(url: String, chooserTitle: String?, promise: Promise) {
        val ticket = externalLaunch.next()
        fun failed(error: Exception) {
            DebugLogger.log("ARCHIVE_EXTERNAL_ERR", isoFailureDetails(error))
            try { stopExternalStreamBridge() } catch (cleanup: Exception) { error.addSuppressed(cleanup) }
            promise.reject("E_EXTERNAL_PLAYER", error)
        }
        fun dispatch(resolved: Uri, player: String?) {
            var local: String? = null
            try {
                var uri = resolved
                if (uri.host == "127.0.0.1" || uri.host == "localhost") {
                    local = SecurityVaultModule.preparePlayerUrl(uri.toString())
                    uri = Uri.parse(local)
                    ArchiveStreamService.start(reactApplicationContext, ArchiveProxyStreams.claimExternal(local))
                    SecurityVaultModule.prefetchExternalLaunch(uri.toString())
                }
                val intent = externalVideoIntent(uri)
                intent.setPackage(player)
                DebugLogger.log("EXTERNAL_PLAYER_LAUNCH", "uri=${safeStreamUrl(uri.toString())} player=$player")
                reactApplicationContext.startActivity(if (player != null) intent else
                    Intent.createChooser(intent, chooserTitle).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                promise.resolve(true)
            } catch (e: Exception) {
                local?.let { ArchiveProxyStreams.stop(it) }
                failed(e)
            }
        }

        fun launch(player: String?) {
            val resolved = try {
                resolvePlayableUri(SecurityVaultModule.externalPlayerUrl(url, player))
            } catch (error: Exception) {
                if (!externalLaunch.dispatch(ticket) { failed(error) }) promise.resolve(false)
                return
            }
            val sent = externalLaunch.dispatch(ticket) {
                dispatch(resolved, player)
            }
            if (!sent) promise.resolve(false)
        }
        val player = if (chooserTitle == null) "org.videolan.vlc" else null
        // Registering a protected direct file can require a remote size probe.
        if (WorkerAccess.isWorker(url)) java.util.concurrent.ForkJoinPool.commonPool().execute { launch(player) }
        else launch(player)
    }

    @ReactMethod
    fun stopExternalStreamBridge() {
        ArchiveStreamService.setAppForeground(true)
    }

    @ReactMethod
    fun setArchiveBridgeAppForeground(foreground: Boolean) {
        if (foreground && !ArchiveProxyStreams.hasActivePlayback()) SecurityVaultModule.evictIsoChunks(false)
        ArchiveStreamService.setAppForeground(foreground)
    }

    @ReactMethod
    fun getSystemLevels(promise: Promise) {
        try {
            val audioManager = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
            val curVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
            val volume = PlaybackVolume.capture(curVol, maxVol, currentVolume)
            currentVolume = volume
            OnyxGainAudioProcessor.setLevel(volume.pcmLevel)

            var brightRatio = 0.5
            val activity = reactApplicationContext.currentActivity
            val winBright = activity?.window?.attributes?.screenBrightness ?: -1f
            if (winBright in 0f..1f) {
                brightRatio = winBright.toDouble()
            } else {
                try {
                    val sysBright = Settings.System.getInt(
                        reactApplicationContext.contentResolver,
                        Settings.System.SCREEN_BRIGHTNESS
                    )
                    brightRatio = (sysBright / 255.0).coerceIn(0.01, 1.0)
                } catch (_: Exception) {}
            }

            val map = Arguments.createMap().apply {
                putDouble("volume", volume.level)
                putDouble("brightness", brightRatio.coerceIn(0.01, 1.0))
            }
            promise.resolve(map)
        } catch (e: Exception) {
            val map = Arguments.createMap().apply {
                putDouble("volume", 0.8)
                putDouble("brightness", 0.6)
            }
            promise.resolve(map)
        }
    }

    @ReactMethod
    fun setSystemBrightness(level: Double) {
        val clamped = level.toFloat().coerceIn(0.01f, 1.0f)
        UiThreadUtil.runOnUiThread {
            try {
                val activity = reactApplicationContext.currentActivity ?: return@runOnUiThread
                val window = activity.window ?: return@runOnUiThread
                val params = window.attributes
                params.screenBrightness = clamped
                window.attributes = params
            } catch (_: Exception) {}
        }
    }

    @ReactMethod
    fun resetWindowBrightness() {
        UiThreadUtil.runOnUiThread { reactApplicationContext.currentActivity?.window?.resetPlayerBrightness() }
    }

    @ReactMethod
    fun setSystemVolume(level: Double) {
        try {
            val audioManager = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val stream = AudioManager.STREAM_MUSIC
            val volume = PlaybackVolume(level.coerceIn(0.0, 2.0), audioManager.getStreamMaxVolume(stream).coerceAtLeast(1))
            // Deduplicate only hardware writes. PCM gain can change at every
            // percentage point even while the hardware stays at its maximum.
            if (audioManager.getStreamVolume(stream) != volume.step) {
                audioManager.setStreamVolume(stream, volume.step, 0)
            }
            OnyxGainAudioProcessor.setLevel(volume.pcmLevel)
            currentVolume = volume
        } catch (_: Exception) {}
    }

    private fun findViewByTagId(root: View?, targetId: String): View? {
        if (root == null) return null
        val recursiveMatch = findViewByTagRecursive(root, targetId)
        if (recursiveMatch != null) return recursiveMatch
        try {
            val found = ReactFindViewUtil.findView(root, targetId)
            if (found != null && found.isShown) return found
        } catch (_: Exception) {}
        return null
    }

    private fun findViewByTagRecursive(view: View?, targetId: String): View? {
        if (view == null || view.visibility != View.VISIBLE) return null
        try {
            val resId = reactApplicationContext.resources.getIdentifier("view_tag_native_id", "id", reactApplicationContext.packageName)
            if (resId != 0) {
                val tagVal = view.getTag(resId)
                if (tagVal is String && tagVal == targetId && view.isShown) return view
            }
        } catch (_: Exception) {}
        if (view is ViewGroup) {
            // Search top-most overlay children first (reverse order) so active overlays always win!
            for (i in view.childCount - 1 downTo 0) {
                val childFound = findViewByTagRecursive(view.getChildAt(i), targetId)
                if (childFound != null) return childFound
            }
        }
        return null
    }

    @ReactMethod
    fun focusByNativeId(nativeId: String) {
        if (nativeId.isEmpty()) return
        UiThreadUtil.runOnUiThread {
            try {
                val activity = reactApplicationContext.currentActivity ?: return@runOnUiThread
                val decor = activity.window?.decorView ?: return@runOnUiThread
                val target = findViewByTagId(decor, nativeId)
                if (target != null) {
                    target.isFocusable = true
                    target.isFocusableInTouchMode = false
                    target.requestFocus()
                }
            } catch (_: Exception) {}
        }
    }

    @ReactMethod
    fun ensureValidFocus(fallbackNativeId: String) {
        if (fallbackNativeId.isEmpty()) return
        UiThreadUtil.runOnUiThread {
            try {
                val activity = reactApplicationContext.currentActivity ?: return@runOnUiThread
                val decor = activity.window?.decorView ?: return@runOnUiThread
                val current = activity.currentFocus
                val resId = reactApplicationContext.resources.getIdentifier("view_tag_native_id", "id", reactApplicationContext.packageName)
                val currentTag = if (current != null && resId != 0) current.getTag(resId) as? String else null
                if (current == null || currentTag.isNullOrEmpty()) {
                    val target = findViewByTagId(decor, fallbackNativeId)
                    if (target != null) {
                        target.isFocusable = true
                        target.isFocusableInTouchMode = false
                        target.requestFocus()
                    }
                }
            } catch (_: Exception) {}
        }
    }

}

private val Uri.videoExtension get() = lastPathSegment?.substringAfterLast('.')?.lowercase()

private val directRetryDelaysMs = longArrayOf(400, 1000, 2200, 4000)

internal class DirectMediaRetryInterceptor(
    private val pause: (Call, Long) -> Unit = { call, delay ->
        // OkHttp cancels a call on seek without interrupting its dispatcher thread.
        var remaining = delay
        while (remaining > 0 && !call.isCanceled()) {
            val step = minOf(remaining, 100L)
            Thread.sleep(step)
            remaining -= step
        }
    }
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val initial = chain.request()
        var response = chain.proceed(initial)
        if (initial.method != "GET" && initial.method != "HEAD") return response
        for (delay in directRetryDelaysMs) {
            if (response.code !in retryableStatus) break
            response.close()
            try {
                pause(chain.call(), delay)
            } catch (e: InterruptedException) {
                Thread.currentThread().interrupt()
                throw InterruptedIOException("Media retry interrupted").apply { initCause(e) }
            }
            if (chain.call().isCanceled()) throw InterruptedIOException("Media request cancelled")
            response = chain.proceed(initial.newBuilder().header("Cache-Control", "no-cache").build())
        }
        return response
    }

    private companion object {
        val retryableStatus = setOf(404, 408, 429, 500, 504)
    }
}

private val handoverLoadDelaysMs = longArrayOf(1000, 1500, 2500, 3500, 4000, 4000)

internal class DirectMediaLoadPolicy : DefaultLoadErrorHandlingPolicy(handoverLoadDelaysMs.size) {
    override fun getRetryDelayMsFor(info: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
        val error = info.exception
        val causes = generateSequence<Throwable>(error) { it.cause }.take(12)
        val status = causes.filterIsInstance<HttpDataSource.InvalidResponseCodeException>().firstOrNull()?.responseCode
        // The interceptor revalidates stale links. Media3 owns gateway and connection
        // retries so an interrupted progressive load can retain its current byte position.
        if (status != null && status != 502 && status != 503) return C.TIME_UNSET
        if (super.getRetryDelayMsFor(info) == C.TIME_UNSET) return C.TIME_UNSET
        val transient = status != null || causes.any { it is java.net.UnknownHostException ||
            it is java.net.SocketException || it is java.net.SocketTimeoutException ||
            it is HttpDataSource.HttpDataSourceException && (it.reason == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED ||
                it.reason == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ||
                it.reason == PlaybackException.ERROR_CODE_IO_UNSPECIFIED) }
        return (if (transient) handoverLoadDelaysMs else directRetryDelaysMs)
            .getOrNull(info.errorCount - 1) ?: C.TIME_UNSET
    }
}

/** Direct progressive HTTP has no upstream proxy retry budget during a mobile handover. */
internal class DirectHttpLoadPolicy : DefaultLoadErrorHandlingPolicy() {
    private companion object {
        val networkDelaysMs = longArrayOf(
            1000, 1500, 2500, 3500, 4000, 4500, 5000,
            5500, 5500, 5500, 5500, 6000, 6000, 6000, 6000, 6000, 6000
        )
    }

    override fun getMinimumLoadableRetryCount(dataType: Int) = networkDelaysMs.size

    override fun getRetryDelayMsFor(info: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
        var cause: Throwable? = info.exception
        var transient: Throwable? = null
        var gateway: Int? = null
        val seen = java.util.Collections.newSetFromMap(java.util.IdentityHashMap<Throwable, Boolean>())
        while (cause != null) {
            if (!seen.add(cause)) return C.TIME_UNSET
            when (cause) {
                is HttpDataSource.InvalidResponseCodeException -> {
                    if (cause.responseCode !in setOf(502, 503)) return C.TIME_UNSET
                    gateway = cause.responseCode
                }
                is java.net.UnknownHostException, is java.net.SocketException,
                is java.net.SocketTimeoutException, is java.io.EOFException -> transient = cause
                is HttpDataSource.HttpDataSourceException -> if (cause.reason in setOf(
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
                    PlaybackException.ERROR_CODE_IO_UNSPECIFIED)) transient = cause
                // Android wraps DNS failures in this non-SDK class.
                else -> if (cause.javaClass.name == "android.system.GaiException") transient = cause
            }
            cause = cause.cause
        }
        if (super.getRetryDelayMsFor(info) == C.TIME_UNSET) return C.TIME_UNSET
        val delays = if (gateway != null || transient != null) networkDelaysMs else directRetryDelaysMs
        val delay = delays.getOrNull(info.errorCount - 1) ?: return C.TIME_UNSET
        val reason = gateway?.let { "HTTP $it" } ?: (transient ?: info.exception).javaClass.simpleName
        DebugLogger.log("EXO_LOAD_RETRY", "attempt=${info.errorCount} delayMs=$delay err=$reason")
        return delay
    }
}

internal fun isoExtractors(uri: Uri, profile: BluRayProfile?, dv: Boolean, bufferedPgs: BufferedPgsDialogues? = null,
                           audioPolicy: IsoAudioClockGuard? = null): ExtractorsFactory = when (uri.videoExtension) {
    "vob" -> PsExtractor.FACTORY
    "m2ts", "ts" -> ExtractorsFactory { arrayOf(BluRayTsExtractor(profile, dv, bufferedDialogues = bufferedPgs,
        corePids = audioPolicy?.corePids.orEmpty(), registerHdPid = { audioPolicy?.registerHdPid(it) },
        audioMuted = { audioPolicy?.skipAudio(it) == true })) }
    else -> DefaultExtractorsFactory().setSubtitleParserFactory(DefaultSubtitleParserFactory())
}

internal fun externalVideoIntent(uri: Uri) = Intent(Intent.ACTION_VIEW).apply {
    setDataAndType(uri, "video/*")
    putExtra(Intent.EXTRA_TITLE, uri.lastPathSegment ?: "Onyx")
    putExtra("title", uri.lastPathSegment ?: "Onyx")
    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
}

internal fun dvdMpeg2Unsupported(tracks: Tracks): Boolean {
    val videos = tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO }
    return videos.none { it.isSupported } && videos.any { group ->
        (0 until group.length).any { group.getTrackFormat(it).sampleMimeType == "video/mpeg2" }
    }
}

private object VideoFormatDiagnostics : AnalyticsListener {
    override fun onVideoInputFormatChanged(eventTime: AnalyticsListener.EventTime, format: androidx.media3.common.Format,
                                           decoderReuseEvaluation: androidx.media3.exoplayer.DecoderReuseEvaluation?) {
        val mime = format.sampleMimeType
        val codecs = format.codecs.orEmpty().lowercase(java.util.Locale.ROOT)
        val transfer = format.colorInfo?.colorTransfer
        val profile = androidx.media3.common.util.CodecSpecificDataUtil.getCodecProfileAndLevel(format)?.first
        val mode = when {
            mime == "video/dolby-vision" || codecs.split(',').any {
                it.trim().substringBefore('.') in setOf("dvhe", "dvh1", "dav1", "dvav", "dva1")
            } -> "DV"
            mime == "video/hevc" && profile == android.media.MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10HDR10Plus ||
                mime == "video/av01" && profile == android.media.MediaCodecInfo.CodecProfileLevel.AV1ProfileMain10HDR10Plus ||
                mime == "video/x-vnd.on2.vp9" && profile in listOf(android.media.MediaCodecInfo.CodecProfileLevel.VP9Profile2HDR10Plus,
                    android.media.MediaCodecInfo.CodecProfileLevel.VP9Profile3HDR10Plus) -> "HDR10+"
            transfer == C.COLOR_TRANSFER_ST2084 -> "HDR10"
            transfer == C.COLOR_TRANSFER_HLG -> "HLG"
            else -> "SDR"
        }
        DebugLogger.log("EXO_VIDEO_FORMAT", "mode=$mode mime=$mime codecs=$codecs resolution=${format.width}x${format.height} colorTransfer=$transfer")
    }
}

private class DvdDiagnostics(private val unsupported: () -> Unit) : AnalyticsListener {
    private var reported = false
    override fun onTracksChanged(eventTime: AnalyticsListener.EventTime, tracks: Tracks) {
        val videos = tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO }
        if (!reported && dvdMpeg2Unsupported(tracks)) {
            reported = true
            unsupported()
        }
        for (group in videos) {
            for (index in 0 until group.length) {
                val format = group.getTrackFormat(index)
                DebugLogger.log("DVD_VIDEO_FORMAT", "mime=${format.sampleMimeType} codecs=${format.codecs} " +
                    "size=${format.width}x${format.height} supported=${group.isTrackSupported(index)} selected=${group.isTrackSelected(index)}")
            }
        }
    }

    override fun onVideoCodecError(eventTime: AnalyticsListener.EventTime, videoCodecError: Exception) {
        DebugLogger.log("DVD_RENDERER_ERROR", isoFailureDetails(videoCodecError))
    }

    override fun onPlayerError(eventTime: AnalyticsListener.EventTime, error: PlaybackException) {
        DebugLogger.log("DVD_RENDERER_ERROR", "code=${error.errorCodeName} ${isoFailureDetails(error)}")
    }
}

package com.gdstream

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.security.NetworkSecurityPolicy
import android.util.Base64
import android.view.Surface
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import org.json.JSONObject
import java.io.File
import java.security.KeyStore

internal object MpvNative {
    init { System.loadLibrary("onyxmpv") }
    external fun create(surface: Surface): Long
    external fun option(id: Long, name: String, value: String): Int
    external fun initialize(id: Long): Int
    external fun set(id: Long, name: String, value: String): Int
    external fun read(id: Long, name: String): ByteArray?
    external fun command(id: Long, args: Array<out String>): Int
    external fun errorString(code: Int): String
    external fun poll(id: Long): Int
    external fun warning(id: Long): ByteArray?
    external fun continueLoad(id: Long): Int
    external fun destroy(id: Long)
}

internal fun mpvError(message: String, reason: String? = null) = Arguments.createMap().apply {
    putMap("error", Arguments.createMap().apply {
        putString("errorCode", "MPV_PLAYBACK")
        putString("errorString", message)
        if (reason != null) putString("reason", reason)
    })
}

// FFmpeg's mbedTLS backend cannot read AndroidCAStore directly. Regenerate from
// the platform's system anchors once per process, never from a user-supplied file.
private object MpvTrust {
    private var bundle: File? = null
    @Synchronized fun pem(context: Context): String {
        bundle?.takeIf { it.isFile }?.let { return it.absolutePath }
        val store = KeyStore.getInstance("AndroidCAStore").apply { load(null, null) }
        val file = File(context.cacheDir, "mpv-system-roots.pem")
        file.bufferedWriter().use { out ->
            for (alias in store.aliases()) {
                if (!alias.startsWith("system:")) continue
                val cert = store.getCertificate(alias) ?: continue
                out.write("-----BEGIN CERTIFICATE-----\n")
                out.write(Base64.encodeToString(cert.encoded, Base64.DEFAULT))
                out.write("-----END CERTIFICATE-----\n")
            }
        }
        check(file.length() > 0)
        bundle = file
        return file.absolutePath
    }
}

internal class MpvSession(
    private val context: Context, private val worker: Handler, initial: MpvControls,
    private val profile5Hint: Boolean,
    private val send: (MpvSession, String, WritableMap) -> Unit
) : AutoCloseable {
    var requested = initial // UI thread only
    private var current = initial
    private var handle = 0L
    private var loaded = false
    private var ready = false
    private var finished = false
    private var buffering = false
    private var pendingSeek: Double? = null
    private var nextProgress = 0L
    private var nextStats = 0L
    private var videoSurface: Surface? = null
    private var sourceFps = 0f
    private var externalUri: String? = null
    private val descriptors = mutableMapOf<String, ParcelFileDescriptor>()
    private var authenticated = false
    private var proxy: MpvRangeProxy? = null
    private var audioProxy: MpvRangeProxy? = null
    private val diagnostics = MpvDiagnostics()
    private val sessionId = sessionIds.incrementAndGet()

    private class MpvFailure(val reason: String) : Exception()
    private fun requireSuccess(operation: String, code: Int) {
        if (code < 0) throw MpvFailure("$operation: ${MpvNative.errorString(code)} ($code)")
    }

    private fun option(key: String, value: String) =
        requireSuccess("option $key", MpvNative.option(handle, key, value))
    private fun set(key: String, value: String) = MpvNative.set(handle, key, value)
    private fun property(key: String) = MpvNative.read(handle, key)?.toString(Charsets.UTF_8)
    private fun seconds(key: String) = property(key)?.toDoubleOrNull()?.takeIf { it.isFinite() } ?: 0.0
    private fun command(vararg args: String) = MpvNative.command(handle, args)
    private fun emit(name: String, data: WritableMap = Arguments.createMap()) = send(this, name, data)
    private fun buffer(value: Boolean) {
        if (buffering == value) return
        buffering = value
        emit("onBuffer", Arguments.createMap().apply { putBoolean("isBuffering", value) })
    }

    private fun input(raw: String): String {
        val uri = Uri.parse(raw)
        return when (uri.scheme) {
            "file", "content" -> {
                val file = descriptors.getOrPut(raw) {
                    checkNotNull(context.contentResolver.openFileDescriptor(uri, "r"))
                }
                "fd://${file.fd}"
            }
            "https", "http" -> {
                check(!authenticated || WorkerAccess.isWorker(raw))
                // External audio on a proxied Worker session needs its own scoped grant.
                if (proxy != null && WorkerAccess.isWorker(raw)) {
                    MpvRangeProxy(raw, replay = false, warn = diagnostics::add).also { audioProxy = it }.url
                } else raw
            }
            null -> { check(raw.startsWith('/')); Uri.fromFile(File(raw)).toString() }
            else -> error("Unknown media scheme")
        }
    }

    fun open(surface: Surface, uri: String, start: Double) {
        guarded {
            buffer(true)
            handle = MpvNative.create(surface)
            if (handle == 0L) throw MpvFailure("create or attach surface failed")
            videoSurface = surface
            // Vidzer's fast profile uses bilinear scaling and disables dithering.
            option("profile", "fast")
            option("vo", "gpu-next")
            option("gpu-api", "opengl")
            option("gpu-context", "android")
            option("hwdec", "mediacodec")
            option("deband", "no")
            option("target-colorspace-hint", "no")
            option("target-prim", "bt.709")
            option("target-trc", "bt.1886")
            option("target-peak", "100")
            option("tone-mapping", "spline")
            // Slightly gentler than the 0.5 default to retain near-black detail.
            option("tone-mapping-spline-contrast", "0.4")
            option("gamut-mapping-mode", "perceptual")
            option("hdr-compute-peak", "yes")
            option("gpu-shader-cache-dir", File(context.cacheDir, "mpv-shaders").apply { mkdirs() }.absolutePath)
            option("idle", "yes")
            option("autoload-files", "no")
            option("user-agent", "GDStream")
            option("network-timeout", "20")
            authenticated = WorkerAccess.isWorker(uri)
            val source = Uri.parse(uri)
            // Preserve the existing archive/ISO proxy and relative playlist resolution.
            val host = source.host.orEmpty()
            val remote = host.isNotEmpty() && host !in listOf("localhost", "127.0.0.1", "::1", "[::1]")
            val progressive = remote && !playlist.containsMatchIn(source.path.orEmpty())
            if (progressive && (source.scheme == "https" || (source.scheme == "http" &&
                    NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted(host)))) {
                proxy = MpvRangeProxy(uri, warn = diagnostics::add)
            }
            // Brackets quote the comma-separated HTTP list as one mpv option value.
            val reconnect = "reconnect=1,reconnect_streamed=1,reconnect_on_network_error=1," +
                "reconnect_on_http_error=[429,500,502,503,504],reconnect_delay_max=5"
            // Limit loopback TCP read-ahead too, so it cannot evict the preceding GOP.
            val redirects = if (authenticated) ",max_redirects=0" else ""
            val receiveBuffer = if (proxy != null) ",recv_buffer_size=131072" else ""
            option("stream-lavf-o", reconnect + redirects + receiveBuffer)
            // Leave room for the keyframe behind playback inside the 24 MiB byte window.
            if (proxy != null) option("demuxer-max-bytes", "12MiB")
            else option("demuxer-max-bytes", "32MiB")
            option("demuxer-max-back-bytes", "16MiB")
            option("demuxer-donate-buffer", "no")
            option("demuxer-readahead-secs", "15")
            // Network caching otherwise overrides demuxer-readahead-secs.
            option("cache-secs", "15")
            if (uri.startsWith("https:", true)) {
                option("tls-verify", "yes")
                option("tls-ca-file", MpvTrust.pem(context))
            }
            if (authenticated) {
                option("access-references", "no")
                // Never send a Worker bearer over loopback. The proxy obtains a
                // current grant for each upstream request, including reconnects.
                if (proxy == null) {
                    WorkerAccess.beforeRange(uri)
                    option("http-header-fields", "Authorization: ${WorkerAccess.bearer()}")
                }
            }
            if (start > 0) option("start", start.toString())
            option("pause", if (current.paused) "yes" else "no")
            option("speed", current.rate.toString())
            option("volume-max", "200")
            option("volume", (current.volume * 100).toString())
            option("sid", "no")
            option("android-surface-size", "${current.width}x${current.height}")
            requireSuccess("initialize", MpvNative.initialize(handle))
            requireSuccess("loadfile", command("loadfile", proxy?.url ?: input(uri), "replace"))
            worker.post(tick)
        }
    }

    fun update(settings: MpvControls) = guarded {
        val previous = current
        current = settings
        if (previous.paused != settings.paused) set("pause", if (settings.paused) "yes" else "no")
        if (previous.rate != settings.rate) set("speed", settings.rate.toString())
        if (ready && (previous.paused != settings.paused || previous.rate != settings.rate))
            updateFrameRate()
        if (previous.width != settings.width || previous.height != settings.height)
            set("android-surface-size", "${settings.width}x${settings.height}")
        if (loaded) applySelection(previous)
    }

    fun seek(seconds: Double) = guarded {
        if (!loaded) pendingSeek = seconds else {
            requireSuccess("seek", command("seek", seconds.toString(), "absolute+exact"))
            nextProgress = 0
        }
    }

    private data class Track(val id: String, val type: String, val path: String, val external: Boolean)
    private fun tracks(): List<Track> {
        val count = property("track-list/count")?.toIntOrNull() ?: 0
        return (0 until count).mapNotNull { index ->
            val path = "track-list/$index"
            val type = property("$path/type") ?: return@mapNotNull null
            val id = property("$path/id") ?: return@mapNotNull null
            Track(id, type, path, property("$path/external") == "yes")
        }
    }
    private fun catalog(items: List<Track>, type: String): WritableArray = Arguments.createArray().apply {
        items.filter { it.type == type && !it.external }.forEachIndexed { index, track ->
            pushMap(Arguments.createMap().apply {
                putInt("index", index)
                putString("title", property("${track.path}/title").orEmpty())
                putString("language", property("${track.path}/lang").orEmpty())
                putString("type", property("${track.path}/codec").orEmpty())
                putBoolean("isDefault", property("${track.path}/default") == "yes")
                putBoolean("selected", property("${track.path}/selected") == "yes")
            })
        }
    }

    private fun select(items: List<Track>, type: String, selection: MpvTrack?) {
        val id = when (selection?.type) {
            "disabled" -> "no"
            "index" -> {
                val i = selection.value?.toIntOrNull() ?: return
                items.filter { it.type == type && !it.external }.getOrNull(i)?.id ?: return
            }
            else -> if (type == "audio") "auto" else "no"
        }
        val key = if (type == "audio") "aid" else "sid"
        if (property(key) != id) set(key, id)
    }

    private fun applySelection(previous: MpvControls?) {
        if (previous?.cover != current.cover) set("panscan", if (current.cover) "1" else "0")
        if (previous?.subtitleSize != current.subtitleSize) set("sub-scale", (current.subtitleSize / 20).toString())
        if (previous != null && previous.audio == current.audio && previous.text == current.text) {
            if (previous.volume != current.volume) set("volume", (current.volume * 100).toString())
            return
        }
        val audio = current.audio
        val external = if (audio?.type == "external") JSONObject(checkNotNull(audio.value)) else null
        val uri = external?.getString("uri")
        if (externalUri != uri) {
            tracks().filter { it.type == "audio" && it.external }.forEach { command("audio-remove", it.id) }
            audioProxy?.close()
            audioProxy = null
            if (uri != null) requireSuccess("audio-add", command("audio-add", input(uri), "select"))
            externalUri = uri
        }
        val externalChanged = previous?.audio != audio && (external != null || previous?.audio?.type == "external")
        if (externalChanged)
            set("audio-delay", ((external?.optDouble("syncMs", 0.0) ?: 0.0) / 1000).toString())
        if (externalChanged || previous?.volume != current.volume)
            set("volume", ((external?.optDouble("volume", current.volume) ?: current.volume) * 100).toString())
        val items = tracks()
        if (uri == null && (previous == null || previous.audio != current.audio)) select(items, "audio", audio)
        if (previous == null || previous.text != current.text) select(items, "sub", current.text)
        val refreshed = tracks()
        emit("onAudioTracks", Arguments.createMap().apply { putArray("audioTracks", catalog(refreshed, "audio")) })
        emit("onTextTracks", Arguments.createMap().apply { putArray("textTracks", catalog(refreshed, "sub")) })
    }

    // on_loaded runs before mpv opens the selected decoder. OES converts
    // Profile 5 IPTPQc2 as YUV, so keep its planes available to libplacebo.
    // A Dolby Vision color matrix alone is ambiguous (Profile 8 also uses it).
    private fun configureDecoder() {
        try {
            val profile = property("current-tracks/video/dolby-vision-profile")?.toIntOrNull()
            val copy = if (profile != null && profile > 0) profile == 5 else profile5Hint
            if (copy) {
                requireSuccess("Profile 5 hwdec", set("hwdec", "mediacodec-copy"))
                requireSuccess("Profile 5 peak", set("hdr-compute-peak", "no"))
            }
        } finally {
            requireSuccess("continue on_loaded", MpvNative.continueLoad(handle))
        }
    }

    private fun fileLoaded() {
        loaded = true
        applySelection(null)
        pendingSeek?.let { pendingSeek = null; seek(it) }
        val items = tracks()
        emit("onLoad", Arguments.createMap().apply {
            putDouble("duration", seconds("duration"))
            putDouble("currentTime", seconds("time-pos"))
            putArray("audioTracks", catalog(items, "audio"))
            putArray("textTracks", catalog(items, "sub"))
            putArray("videoTracks", Arguments.createArray())
            putMap("naturalSize", Arguments.createMap().apply {
                val w = seconds("dwidth")
                val h = seconds("dheight")
                putDouble("width", w)
                putDouble("height", h)
                putString("orientation", if (w >= h) "landscape" else "portrait")
            })
        })
    }

    private fun updateFrameRate() {
        if (Build.VERSION.SDK_INT < 30) return
        val surface = videoSurface?.takeIf { it.isValid } ?: return
        val fps = if (finished || current.paused) 0f else sourceFps * current.rate.toFloat()
        // Advisory only. The surface can disappear between isValid and setFrameRate.
        runCatching { surface.setFrameRate(fps, Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE) }
    }

    private fun logStats(reason: String, now: Long) {
        nextStats = now + 10_000L
        // Only query fixed playback properties. Options and track metadata can contain credentials.
        val decoder = property("hwdec-current")
        val path = when (decoder) {
            "mediacodec" -> "direct"
            "mediacodec-copy" -> "copy"
            "no" -> "software"
            else -> "unknown"
        }
        val details = STATS_PROPERTIES.joinToString(" ") { "$it=${property(it) ?: "unavailable"}" }
        DebugLogger.logDeferred("MPV_STATS",
            "session=$sessionId reason=$reason hwdec-current=${decoder ?: "unavailable"} decode=$path $details ${proxy?.stats.orEmpty()}")
    }

    private val tick = object : Runnable {
        override fun run() = guarded {
            var statsReason: String? = null
            while (true) {
                when (val event = MpvNative.poll(handle)) {
                    0 -> break
                    1 -> fileLoaded()
                    2 -> if (loaded && !ready) {
                        if (property("current-vo") != "gpu-next") throw MpvFailure("gpu-next unavailable")
                        ready = true
                        sourceFps = seconds("container-fps").toFloat()
                        updateFrameRate()
                        statsReason = "start"
                        emit("onReadyForDisplay")
                    }
                    3 -> { finished = true; emit("onEnd"); return@guarded }
                    4 -> if (ready && statsReason == null) statsReason = "track-change"
                    5 -> throw MpvFailure("unexpected player shutdown")
                    6 -> throw MpvFailure("event queue overflow")
                    7 -> configureDecoder()
                    8 -> MpvNative.warning(handle)?.let { diagnostics.warning(it.toString(Charsets.UTF_8)) }
                    else -> requireSuccess("end-file", event)
                }
            }
            if (ready) {
                buffer(property("paused-for-cache") == "yes")
                val now = SystemClock.uptimeMillis()
                if (statsReason != null || (!current.paused && now >= nextStats))
                    logStats(statsReason ?: "periodic", now)
                if (now >= nextProgress) {
                    nextProgress = now + current.interval
                    val time = seconds("time-pos")
                    emit("onProgress", Arguments.createMap().apply {
                        putDouble("currentTime", time)
                        putDouble("seekableDuration", seconds("duration"))
                        putDouble("playableDuration", time + seconds("demuxer-cache-duration"))
                    })
                }
            }
            worker.postDelayed(this, if (current.interval < 100) 40L else 100L)
        }
    }

    private inline fun guarded(block: () -> Unit) {
        if (finished) return
        try { block() }
        catch (error: MpvFailure) { fail(error.reason) }
        catch (error: Exception) { fail(error.javaClass.simpleName) }
        catch (error: LinkageError) { fail(error.javaClass.simpleName) }
    }

    private fun fail(reason: String) {
        finished = true
        // MPV_PLAY_ERR receives only the bounded allowlisted diagnostics.
        val details = if (reason.startsWith("end-file")) diagnostics.summary() else ""
        emit("onError", mpvError("SDR (Tone-Mapped) playback failed. Reopen the title or choose another format.",
            "session=$sessionId $reason" + if (details.isEmpty()) "" else " | $details"))
    }

    override fun close() {
        finished = true
        worker.removeCallbacks(tick)
        updateFrameRate()
        videoSurface = null
        proxy?.close()
        proxy = null
        audioProxy?.close()
        audioProxy = null
        if (handle != 0L) MpvNative.destroy(handle)
        handle = 0L
        descriptors.values.forEach { runCatching { it.close() } }
        descriptors.clear()
    }

    private companion object {
        val sessionIds = java.util.concurrent.atomic.AtomicLong()
        val playlist = Regex("""\.(m3u8?|mpd|ism|pls)(/|$)""", RegexOption.IGNORE_CASE)
        val STATS_PROPERTIES = listOf(
            "vo-configured", "current-vo", "gpu-api", "hwdec-interop", "video-params/pixelformat",
            "current-tracks/video/dolby-vision-profile", "video-params/colormatrix", "video-out-params/colormatrix",
            "target-peak", "hdr-compute-peak", "container-fps", "estimated-vf-fps", "frame-drop-count", "vo-delayed-frame-count",
            "decoder-frame-drop-count", "avsync", "paused-for-cache", "demuxer-cache-duration"
        )
    }
}

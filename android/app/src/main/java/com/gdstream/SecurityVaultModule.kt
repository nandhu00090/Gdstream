package com.gdstream

import android.annotation.SuppressLint
import kotlin.math.roundToInt
import android.app.Activity
import android.app.ActivityManager
import android.app.Dialog
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.module.annotations.ReactModule
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.FileReader
import java.io.InputStream
import java.io.InputStreamReader
import java.net.CookieHandler
import java.net.CookieManager
import java.net.CookiePolicy
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.Inflater
import java.util.zip.InflaterInputStream
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager
import javax.net.ssl.X509TrustManager

@ReactModule(name = SecurityVaultModule.NAME)
class SecurityVaultModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val ioExecutor = Executors.newCachedThreadPool()

    @Volatile
    private var cachedShieldToken: String = ""

    private data class PinnedTls(val factory: SSLSocketFactory, val trustManager: X509ExtendedTrustManager)

    data class DirectTrailerStream(
        val label: String,
        val height: Int,
        val videoUrl: String
    )

    data class TrailerLanguageOption(
        val langCode: String,
        val langName: String,
        val videoId: String,
        val label: String,
        val isOriginal: Boolean,
        val alternates: List<String> = emptyList()
    )

    data class VerifiedTrailerInfo(
        val engine: String,
        val videoId: String,
        val directStreams: List<DirectTrailerStream>,
        val maxQualityLabel: String,
        val languages: List<TrailerLanguageOption> = emptyList(),
        val activeLangName: String = "",
        val year: String = "",
        val catalogCandidates: String = ""
    )

    internal data class ArchiveEntryTarget(
        val id: String,
        val archiveUrl: String,
        val fileName: String,
        val archiveFormat: String, // "ZIP", "RAR", or "ISO"
        val compressionMethod: Int, // 0 = STORE (Uncompressed), 8 = DEFLATE (ZIP), >0 = RAR Compressed
        val compressedSize: Long,
        val uncompressedSize: Long,
        val localHeaderOffset: Long,
        @Volatile var dataStartOffset: Long = -1L,
        val segments: List<Pair<Long, Long>>? = null,
        val isBdavM2ts: Boolean = false,
        val bluRay: BluRayProfile? = null,
        val resolvedInfo: Map<String, Any>? = null,
        val sourceSize: Long = 0L,
        val standalone: Boolean = false,
        val dvdSegments: List<DvdProxy.Segment> = emptyList(),
        internal val dvdEncoderOverride: DvdProxy.Encoder? = null,
        val indexVariant: String = "",
        @Volatile internal var dvdSequenceHeader: ByteArray? = null,
        val access: ProxyAccess = ProxyAccess()
    ) {
        val discVideoHeight = bluRay?.streams?.filter { it.video }?.maxOfOrNull { it.height }?.takeIf { it > 0 }
            ?: (resolvedInfo?.get("height") as? Number)?.toInt() ?: 0
        @Volatile private var program: BluRayPsi.Program? = bluRay?.program
        fun program(load: () -> ByteArray): BluRayPsi.Program {
            program?.let { return it }
            // Parallel renditions already coalesce byte ranges in IsoChunkCache.
            val parsed = BluRayPsi.program(load()) ?: throw java.io.IOException("Missing Blu-ray PAT/PMT")
            return synchronized(this) { program ?: parsed.also { program = it } }
        }

        @Volatile private var checkedAvc = false
        fun hlsAvc(readOpening: (Int) -> ByteArray): StandaloneBdav.Avc? {
            val profile = bluRay ?: return null
            val pid = profile.mainAvcPid ?: return null
            if (standalone && !checkedAvc && profile.avc == null) {
                // External HLS seeks need SPS/PPS. The built-in TS extractor reads them in-band.
                val length = minOf(compressedSize / 192, StandaloneBdav.HLS_TARGET_PACKETS.toLong()).toInt() * 192
                val parsed = StandaloneBdav.avcConfig(StandaloneBdav.transportPackets(readOpening(length)), pid)
                synchronized(this) {
                    if (profile.avc == null) profile.avc = parsed
                    checkedAvc = true
                }
            }
            return profile.avc
        }

        val dvdPlaylist by lazy {
            if (dvdSegments.isNotEmpty()) dvdSegments else if (fileName.endsWith(".vob", true)) {
                val seconds = (resolvedInfo?.get("durationSec") as? Number)?.toDouble() ?: 0.0
                DvdProxy.estimatedSegments(uncompressedSize, (seconds * 1_000_000).toLong())
            } else emptyList()
        }
        val dvdStartsUs by lazy { dvdPlaylist.runningFold(0L) { start, segment -> start + segment.durationUs } }
        @Volatile var rawSubtitle: Pair<Int, DvdSubtitleWindow>? = null
        val dvdHls by lazy { DvdHls(DvdStreams.from(resolvedInfo.orEmpty())) }
        val dvdEncoder by lazy {
            dvdEncoderOverride ?: run {
                val audio = resolvedInfo?.get("audioTracks") as? List<*>
                val supportedAudio = audio.isNullOrEmpty() || audio.any { (it as? Map<*, *>)?.get("codec") in setOf("AC-3", "DTS", "LPCM", "MPEG Audio") }
                if (!supportedAudio || resolvedInfo == null || dvdPlaylist.isEmpty() || resolvedInfo["videoCodec"] != "MPEG-2") null else
                    DvdProxy.encoder((resolvedInfo.getValue("width") as Number).toInt(), (resolvedInfo.getValue("height") as Number).toInt())
            }
        }
        val bluRayStartsUs by lazy { hls?.segments?.runningFold(0L) { start, segment -> start + segment.durationUs }.orEmpty() }
        internal val hls: BluRayHls? by lazy { if (isBdavM2ts) BluRayHls.create(bluRay, uncompressedSize, standalone,
            bluRay?.streams?.any { it.dts } == true && FfmpegBridge.available) else null }
    }

    private val verifiedTrailerCache = ConcurrentHashMap<String, VerifiedTrailerInfo>()
    internal data class YoutubeProxyTarget(
        val id: String,
        val rawUrl: String,
        val userAgent: String,
        val totalSize: Long,
        val access: ProxyAccess = ProxyAccess()
    )

    private val youtubeStreamRegistry = ConcurrentHashMap<String, YoutubeProxyTarget>()
    private val youtubeChunkCache = ConcurrentHashMap<String, ByteArray>()
    private val youtubeChunkInflight = ConcurrentHashMap<String, java.util.concurrent.Future<ByteArray?>>()
    private class MemberRequest(val source: String, val name: String)
    private val requestedMembers = ConcurrentHashMap.newKeySet<MemberRequest>()
    private val archiveEntryRegistry = RegistrationCache<ArchiveEntryTarget>(
        capacity = 512, budget = minOf(24L * 1024 * 1024, Runtime.getRuntime().maxMemory() / 16),
        weight = { entry ->
            2048L + 2L * (entry.archiveUrl.length + entry.fileName.length) +
                64L * ((entry.segments?.size ?: 0) + entry.dvdSegments.size) +
                48L * (entry.bluRay?.points?.size ?: 0) + (entry.dvdSequenceHeader?.size ?: 0)
        },
        pinned = { entry ->
            entry.access.inUse() || ArchiveProxyStreams.ownsEntry(entry.id) ||
                ArchiveProxyStreams.registry.reading(entry.id) || offlineStreams.reading(entry.id) ||
                requestedMembers.any { it.source == entry.archiveUrl && it.name == entry.fileName }
        },
        evicted = { folderSubtitles.remove(it) }
    )
    // Disk indexes describe bytes. Only this proxy instance can issue a live member handle.
    private val memberNamespace = java.util.UUID.randomUUID().toString()

    private fun archiveDigest(fields: JSONArray): String {
        val bytes = java.security.MessageDigest.getInstance("SHA-256").digest(fields.toString().toByteArray(Charsets.UTF_8))
        return android.util.Base64.encodeToString(bytes, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING)
    }

    private fun registerMember(target: ArchiveEntryTarget, path: String): ArchiveEntryTarget {
        val identity = JSONArray().put(memberNamespace).put(target.archiveUrl.substringBefore('#')).put(target.sourceSize)
            .put(path).put(target.fileName).put(target.archiveFormat).put(target.localHeaderOffset)
            .put(target.compressedSize).put(target.uncompressedSize).put(target.compressionMethod)
        val id = "ze_m_" + archiveDigest(identity)
        return archiveEntryRegistry.computeIfAbsent(id) { target.copy(id = id) }
    }

    private val offlineStreams = ProxyStreamRegistry()
    private val archiveEntryCounter = AtomicInteger(1)

    @Volatile
    private var archiveProxyPort: Int = 0
    @Volatile private var archiveProxyServer: ServerSocket? = null

    private val archiveProxyLock = Any()

    companion object {
        const val NAME = "SecurityVault"
        private val deviceIdLock = Any()
        @Volatile private var directFileUrl: ((String) -> String)? = null
        internal fun protectedMediaUrl(url: String): String =
            if (WorkerAccess.isWorker(url)) checkNotNull(directFileUrl)(url) else url
        @Volatile private var registeredEntry: ((String) -> ArchiveEntryTarget?)? = null
        internal fun archiveEntry(url: String) = ArchiveProxyStreams.streamId(url)?.let { registeredEntry?.invoke(it) }
        internal fun probeUrl(url: String): String {
            val entry = archiveEntry(url) ?: return url
            return ProxyAccess.path(url, entry.access.probeToken())
        }
        internal fun preparePlayerUrl(url: String): String {
            val access = if (ArchiveProxyStreams.streamId(url) == null) null
                else checkNotNull(archiveEntry(url)) { "Archive registration expired" }.access
            return ArchiveProxyStreams.prepare(url, access)
        }
        internal fun archiveEntrySize(url: String) = archiveEntry(url)?.uncompressedSize?.takeIf { it > 0 }
        private val isoChunkCaches = IsoChunkCaches()
        private val hlsSegments = BluRaySegmentCache()
        // Keep cache eviction off the Activity and native module threads. Memory
        // pressure must still win over a foreground-only trim queued just before it.
        private val pressureTrim = java.util.concurrent.atomic.AtomicBoolean()
        private val idleTrim = java.util.concurrent.atomic.AtomicBoolean()
        internal fun evictIsoChunks(pressure: Boolean = true) {
            val pending = if (pressure) pressureTrim else idleTrim
            if (!pending.compareAndSet(false, true)) return
            java.util.concurrent.ForkJoinPool.commonPool().execute {
                try {
                    if (pressure || !ArchiveProxyStreams.hasActivePlayback()) isoChunkCaches.evict()
                } finally { pending.set(false) }
            }
        }
        @Volatile private var bluRayProfile: ((String) -> BluRayProfile?)? = null
        internal fun bluRayProfile(url: String): BluRayProfile? = ArchiveProxyStreams.streamId(url)?.let { bluRayProfile?.invoke(it) }
        @Volatile private var isoMediaInfo: ((String) -> Map<String, Any>?)? = null
        internal fun isoMediaInfo(url: String): Map<String, Any>? = isoMediaInfo?.invoke(url)
        @Volatile private var saveMediaInfo: ((String, com.facebook.react.bridge.ReadableMap) -> Unit)? = null
        internal fun rememberIsoInfo(url: String, info: com.facebook.react.bridge.ReadableMap) {
            ArchiveProxyStreams.streamId(url)?.let { saveMediaInfo?.invoke(it, info) }
        }
        @Volatile private var externalIsoUrl: ((String, String?) -> String)? = null
        @Volatile private var externalPrefetch: ((String) -> Unit)? = null
        internal fun prefetchExternalLaunch(url: String) { externalPrefetch?.invoke(url) }
        @Volatile private var restoreOffline: ((String) -> String)? = null
        internal fun downloadUrl(url: String, lease: ProxyAccess.Download): String {
            if (ArchiveProxyStreams.streamId(url) == null) return url
            val resolved = if (java.net.URI(url).rawQuery == "offline=m2ts")
                checkNotNull(restoreOffline) { "ISO resolver unavailable" }(url) else url
            val entry = checkNotNull(archiveEntry(resolved)) { "Archive registration expired" }
            return lease.sign(resolved, entry.access)
        }
        internal fun externalPlayerUrl(url: String, player: String? = null): String = probeUrl(externalIsoUrl?.invoke(url, player) ?: url)
        @Volatile private var archiveFormat: ((String) -> String?)? = null
        internal fun isIsoStream(url: String): Boolean =
            ArchiveProxyStreams.streamId(url)?.let { archiveFormat?.invoke(it) } == "ISO"
        @Volatile private var cleanupExternal: (String) -> Unit = {}
        internal fun releaseExternal(owner: Long) = ArchiveProxyStreams.releaseExternal(owner, cleanupExternal)
        internal fun stopArchiveStreams(reason: String, resumable: Boolean = false) {
            ArchiveProxyStreams.stopAll(reason)
            IsoRangeReader.cancelAll(reason)
            isoChunkCaches.clear()
            hlsSegments.clear()
            DvdProxy.stop()
            if (resumable) ArchiveProxyStreams.registry.resume()
            DebugLogger.log("ARCHIVE_PROXY_STOP_ALL", reason)
        }
        init {
            try {
                System.loadLibrary("gdcore")
            } catch (_: Throwable) {}
        }
    }

    override fun getName(): String = NAME

    private fun appendDebugLog(tag: String, msg: String) = DebugLogger.log(tag, msg)

    @ReactMethod
    fun getDeviceId(promise: Promise) {
        try {
            val secure = android.provider.Settings.Secure
                .getString(reactApplicationContext.contentResolver, android.provider.Settings.Secure.ANDROID_ID)
            val id = secure?.takeIf { it.isNotBlank() } ?: synchronized(deviceIdLock) {
                val prefs = reactContext.getSharedPreferences("gdstream_device", android.content.Context.MODE_PRIVATE)
                prefs.getString("id", null)?.takeIf { it.isNotBlank() } ?: java.util.UUID.randomUUID().toString().also {
                    check(prefs.edit().putString("id", it).commit()) { "Could not save device ID" }
                }
            }
            promise.resolve(id)
        } catch (error: Exception) { promise.reject("E_DEVICE_ID", "Could not read this device's ID.", error) }
    }

    @ReactMethod
    fun encryptSession(plaintext: String, promise: Promise) {
        ioExecutor.execute {
            try { promise.resolve(SessionCipher.encrypt(plaintext)) }
            catch (_: Exception) { promise.reject("SESSION_ENCRYPT", "Could not secure the saved session.") }
        }
    }

    @ReactMethod
    fun decryptSession(ciphertext: String, promise: Promise) {
        ioExecutor.execute {
            try { promise.resolve(SessionCipher.decrypt(ciphertext)) }
            catch (_: Exception) { promise.reject("SESSION_DECRYPT", "Cannot read the saved session.") }
        }
    }

    @ReactMethod
    fun syncPushSession(sealed: String) {
        runCatching { PushSync.signedIn(reactContext, sealed) }
    }

    @ReactMethod
    fun setAuthToken(token: String?, promise: Promise) =
        updateSession(token, Long.MAX_VALUE, if (token == null) 0L else Long.MAX_VALUE, promise)

    @ReactMethod
    fun publishPlaybackSession(token: String?, expiry: Double, localUntil: Double, promise: Promise) =
        updateSession(token, expiry.toLong(), localUntil.toLong(), promise)

    private fun updateSession(token: String?, expiry: Long, localUntil: Long, promise: Promise) {
        try {
            val wasAuthenticated = WorkerAccess.session.established
            if (localUntil > 0 && !wasAuthenticated) {
                val seed = verifyCertificateAndEnv()
                if (seed == 0x5A3C9E71) WorkerAccess.trust(nSync(1, seed))
            }
            if (localUntil == 0L) runCatching { PushSync.signedOut(reactContext) }
            WorkerAccess.session.publish(token, expiry, localUntil)
            if (wasAuthenticated && localUntil == 0L) {
                directoryReads.values.forEach { it.cancel() }
                stopArchiveStreams("signed out")
                runCatching { reactContext.stopService(android.content.Intent(reactContext, ArchiveStreamService::class.java)) }
                runCatching { OnyxNotifications.clear(reactContext) }
                offlineStreams.stopAll("signed out")
                synchronized(archiveProxyLock) { archiveProxyServer?.close() }
                synchronized(directFiles) {
                    loginGeneration++
                    directFiles.clear()
                    archiveEntryRegistry.clear()
                    folderSubtitles.clear()
                    externalSubtitle = null
                    youtubeStreamRegistry.clear()
                }
                (reactContext.getNativeModule("DownloadEngine") as? DownloadEngineModule)?.pauseForSignOut()
            } else if (!wasAuthenticated && WorkerAccess.session.localAccess) {
                ArchiveProxyStreams.registry.resume()
                offlineStreams.resume()
            }
            promise.resolve(null)
        } catch (error: Exception) { promise.reject("E_AUTH_TOKEN", "Could not update the playback session.", error) }
    }

    @ReactMethod
    fun writeDebugLog(tag: String, msg: String) {
        appendDebugLog(tag, msg)
    }

    init {
        reactContext.cacheDir?.let { directory ->
            val memory = reactContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val television = (reactContext.resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) ==
                Configuration.UI_MODE_TYPE_TELEVISION || reactContext.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
            isoChunkCaches.configure(java.io.File(directory, "iso_cache"),
                IsoDiscPolicy(Runtime.getRuntime().maxMemory(), memory?.isLowRamDevice != false, television), ioExecutor)
        }
        DebugLogger.initialize(reactContext)
        WorkerAccess.session.request = {
            if (reactContext.hasActiveReactInstance()) reactContext.getJSModule(
                com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter::class.java
            ).emit("OnyxPlaybackRenewal", null)
        }
        cleanupExternal = ::stopEntry
        registeredEntry = archiveEntryRegistry::get
        directFileUrl = ::registerDirectFile
        archiveFormat = { id -> archiveEntryRegistry[id]?.archiveFormat }
        externalIsoUrl = { url, player ->
            val entry = ArchiveProxyStreams.streamId(url)?.let { archiveEntryRegistry[it] }
            if (entry?.archiveFormat != "ISO") protectedMediaUrl(url) else if (entry.fileName.endsWith(".vob", true)) {
                val vlc = dvdVlcPlayer(player)
                val avc = ((vlc || player == null) && !entry.standalone && entry.dvdEncoder != null) ||
                    (player != null && dvdPlayerNeedsAvc(player) { DvdProxy.canDecodeMpeg2(entry.resolvedInfo) })
                check(!avc || entry.dvdEncoder != null) { "AVC conversion unavailable for this DVD. Open it in VLC." }
                externalDvdUrl(url, entry.id, entry.fileName, avc, muxed = vlc)
            } else if (!entry.isBdavM2ts) url else if (entry.hls != null) {
                val uri = java.net.URI(url)
                "${uri.scheme}://${uri.rawAuthority}/hls/${entry.id}/index.m3u8"
            } else externalIsoTsUrl(url, entry.fileName, true)
        }
        externalPrefetch = launch@{ url ->
            val entry = ArchiveProxyStreams.streamId(url)?.let { archiveEntryRegistry[it] }
            if (entry != null && entry.archiveFormat == "ISO" && entry.segments != null && entry.sourceSize > 0) {
                if (dvdHlsSource(entry, url)) return@launch primeDvd(entry, 0L)
                val warmSession = IsoReadSession()
                val registration = ArchiveProxyStreams.registry.register(entry.id, false, true, warmSession::cancel)
                ioExecutor.submit {
                    try {
                        val file = IsoVirtualFile(entry.segments, entry.isBdavM2ts)
                        val cache = isoChunkCaches.acquire(entry.archiveUrl, warmSession, entry.sourceSize)
                        val flights = if (entry.isBdavM2ts && !entry.standalone) {
                            val fetch = { from: Long, to: Long, owner: IsoReadSession ->
                                fetchIsoByteRange(entry.archiveUrl, from, to, owner, playbackWindow = true)
                            }
                            if (cache.discHlsBytes(file, entry.discVideoHeight) != null)
                                cache.prefetchPlayback(file, 0L, entry.sourceSize, warmSession, false, entry.discVideoHeight, fetch)
                            else cache.prefetchHls(file, 0L, entry.sourceSize, warmSession, seek = false, fetch = fetch)
                        } else {
                            val firstSegment = if (entry.standalone) entry.hls?.segments?.firstOrNull() else null
                            val length = minOf(file.size, firstSegment?.end ?: (32L * 1024 * 1024)).toInt()
                            cache.prefetch(file.mappedRanges(0L, length), entry.sourceSize, warmSession) { from, to, owner ->
                                if (entry.standalone) readStandalone(entry.archiveUrl, from, to, owner)
                                else fetchIsoByteRange(entry.archiveUrl, from, to, owner)
                            }
                        }
                        appendDebugLog("EXTERNAL_PREFETCH", "entry=${entry.id} pendingBlocks=${flights.size}")
                        flights.forEach { it.get() }
                    } catch (_: Exception) {
                        // Foreground playback retries any failed speculative block.
                    } finally {
                        warmSession.cancel()
                        registration.close()
                    }
                }
            }
        }
        restoreOffline = { url ->
            val uri = java.net.URI(url)
            val id = ArchiveProxyStreams.streamId(url)
            val port = ensureArchiveProxyRunning()
            val active = id?.let { archiveEntryRegistry[it] }
            val link = if (active?.isBdavM2ts == true) "http://127.0.0.1:$port${uri.rawPath}" else {
                val descriptor = uri.rawFragment.orEmpty()
                val source = java.net.URLDecoder.decode(descriptor.substringAfter(':'), "UTF-8")
                val size = descriptor.substringBefore(':').toLongOrNull()?.takeIf { it > 0 } ?: discSize(source, library = true)
                val restored = isoDiskCache.get(source, size)?.let { restoreArchiveFromDisk(it, source) }
                val item = if (restored != null) JSONArray(restored).getJSONObject(0) else
                    parseIsoDiscEntries(source, size, port, null).first.single()
                require(item.getString("name") == uri.path.substringAfterLast('/')) { "Resolved ISO movie changed" }
                item.getString("link")
            }
            "$link?offline=m2ts"
        }
        bluRayProfile = { id -> archiveEntryRegistry[id]?.bluRay }
        saveMediaInfo = { id, info ->
            archiveEntryRegistry[id]?.takeIf { it.archiveFormat == "ISO" && !it.standalone }?.let { entry ->
                try {
                    val json = JSONObject(info.toHashMap())
                    isoDiskCache.rememberInfo(entry.archiveUrl, entry.sourceSize, entry.fileName, json, entry.indexVariant)
                    archiveEntryRegistry.replace(id, entry, entry.copy(resolvedInfo = discInfoMap(json)))
                } catch (error: Exception) { appendDebugLog("ISO_CACHE_WRITE", isoFailureDetails(error)) }
            }
        }
        isoMediaInfo = { url -> ArchiveProxyStreams.streamId(url)?.let { archiveEntryRegistry[it] }?.let { entry ->
            entry.resolvedInfo ?: entry.bluRay?.mediaInfo(entry.uncompressedSize)
        } }
        ioExecutor.submit {
            appendDebugLog("APP_BOOT", "GDStream Native Engine ready (SDK=" + Build.VERSION.SDK_INT + ")")
        }
    }

    @ReactMethod
    fun resolveStandaloneDisc(url: String, name: String, sizeHint: Double, originalLanguage: String, promise: Promise) {
        ioExecutor.submit {
            val inspection = IsoReadSession()
            try {
                val local = if (url.startsWith("file:")) java.io.File(requireNotNull(android.net.Uri.parse(url).path)) else null
                val size = local?.length() ?: sizeHint.toLong().takeIf { it > 0 } ?: discSize(url)
                val vob = name.endsWith(".vob", true) || URL(url).path.endsWith(".vob", true)
                val stride = if (vob) 2048 else 192
                val alignedEnd = size / stride * stride
                if (alignedEnd < stride * 3L) { promise.resolve(url); return@submit }
                val cache = isoChunkCaches.acquire(url, inspection, size)
                fun probe(from: Long, to: Long) = cache.readProbe(from, to, inspection) { first, last, owner ->
                    readStandalone(url, first, last, owner, cancelWithPlayback = false)
                }
                fun sample(window: Int): Pair<ByteArray, ByteArray> {
                    val length = minOf(alignedEnd, window.toLong() / stride * stride)
                    fun read(from: Long) = probe(from, from + length - 1)
                    if (alignedEnd == length) return read(0).let { it to it }
                    val tail = ioExecutor.submit<ByteArray> { read(alignedEnd - length) }
                    val head = read(0)
                    return head to try { tail.get() } catch (error: java.util.concurrent.ExecutionException) {
                        if (vob || !StandaloneBdav.matches(head)) throw error
                        ByteArray(0)
                    }
                }
                if (vob) {
                    val (head, tail) = sample(512 * 1024)
                    val disc = DvdProxy.standalone(head, tail, size, name)
                    val fileName = if (name.endsWith(".vob", true)) name else "$name.vob"
                    val item = registerIsoStreamTarget(url, size, fileName, size, listOf(0L to size),
                        ensureArchiveProxyRunning(), "video/mpeg", dvdInfo = disc?.info,
                        standalone = true, dvdSegments = disc?.segments.orEmpty())
                    promise.resolve(item.getString("link"))
                    return@submit
                }
                val (head, tail) = sample(65536)
                if (!StandaloneBdav.matches(head)) { promise.resolve(url); return@submit }
                var profile = StandaloneBdav.profile(head, tail, name, alignedEnd, originalLanguage)
                if (profile.durationUs == 0L || profile.pcrIndex == null || profile.streams.isEmpty() ||
                    profile.streams.any { it.audio && it.layout.isEmpty() }) {
                    try {
                        val (largerHead, largerTail) = sample(2 * 1024 * 1024)
                        profile = StandaloneBdav.profile(largerHead, largerTail, name, alignedEnd, originalLanguage)
                    } catch (error: Exception) {
                        if (profile.streams.isEmpty()) throw error
                        appendDebugLog("BDAV_PROBE", "Using first PMT after optional probe failed: ${isoFailureDetails(error)}")
                    }
                }
                profile.pcrIndex?.let { index ->
                    StandaloneBdav.sampleAnchors(alignedEnd, ioExecutor) { offset, length, owner ->
                        val bytes = readStandalone(url, offset, offset + length - 1, owner,
                            cancelWithPlayback = false, playbackWindow = true)
                        index.sample(bytes, 192, offset / 192 * 188)
                    }
                }
                val fileName = if (name.endsWith(".m2ts", true)) name else "$name.m2ts"
                val item = registerIsoStreamTarget(url, size, fileName, size, listOf(0L to size),
                    ensureArchiveProxyRunning(), "video/mp2t", bluRay = profile, standalone = true)
                promise.resolve(item.getString("link"))
            } catch (error: Exception) { promise.reject("E_BDAV_PROBE", error) }
            finally { inspection.cancel() }
        }
    }

    @ReactMethod
    fun dvdPlaybackUrl(url: String, promise: Promise) {
        ioExecutor.submit {
            try {
                val entry = ArchiveProxyStreams.streamId(url)?.let { archiveEntryRegistry[it] }
                if (entry == null || !entry.fileName.endsWith(".vob", true)) promise.resolve(url)
                else if (entry.dvdEncoder != null) promise.resolve(probeUrl("http://127.0.0.1:${ensureArchiveProxyRunning()}/hls/${entry.id}/dvd.m3u8"))
                else if (DvdProxy.canDecodeMpeg2(entry.resolvedInfo)) promise.resolve(url)
                else promise.reject("DVD_MPEG2_UNSUPPORTED", "DVD decoder unavailable")
            } catch (error: Exception) { promise.reject("DVD_MPEG2_UNSUPPORTED", error) }
        }
    }

    private fun dvdTitle(url: String) = ArchiveProxyStreams.streamId(url)?.let { archiveEntryRegistry[it] }
        ?.takeIf { it.archiveFormat == "ISO" && !it.standalone && it.fileName.endsWith(".vob", true) }

    @ReactMethod
    fun dvdSubtitleTracks(url: String, promise: Promise) {
        val tracks = dvdTitle(url)?.dvdHls?.tracks?.subtitles.orEmpty()
        promise.resolve(Arguments.fromList(tracks.map { bluRayLanguage(it.language) }))
    }

    @ReactMethod
    fun dvdSubtitleWindow(url: String, track: Int, timeUs: Double, promise: Promise) {
        ioExecutor.execute {
            try {
                val window = builtInDvdWindow(url, track, timeUs.toLong())
                promise.resolve(window?.let { Arguments.makeNativeMap(it.render(track)) })
            } catch (error: Exception) { promise.reject("DVD_SUBTITLE", error) }
        }
    }

    internal fun builtInDvdWindow(url: String, track: Int, timeUs: Long): DvdSubtitleWindow? {
        val entry = dvdTitle(url) ?: return null
        if (track !in entry.dvdHls.tracks.subtitles.indices) return null
        return if (java.net.URI(url).rawPath.startsWith("/hls/")) dvdSubtitles.at(entry.id, timeUs)
            else rawDvdSubtitles(entry, track, timeUs)
    }

    private fun rawDvdSubtitles(entry: ArchiveEntryTarget, track: Int, timeUs: Long): DvdSubtitleWindow? {
        val starts = entry.dvdStartsUs
        if (starts.size < 2 || timeUs !in 0L until starts.last() || entry.sourceSize <= 0) return null
        val previous = entry.rawSubtitle?.takeIf { it.first == track }?.second
        if (previous != null && timeUs in previous.startUs until previous.endUs) return previous
        val search = starts.binarySearch(timeUs)
        val index = if (search < 0) -search - 2 else search
        val owner = IsoReadSession()
        val lease = ArchiveProxyStreams.registry.register(entry.id, false, true, owner::cancel)
        try {
            val file = IsoVirtualFile(checkNotNull(entry.segments), false)
            val cache = isoChunkCaches.acquire(entry.archiveUrl, owner, entry.sourceSize)
            val height = (entry.resolvedInfo?.get("height") as? Number)?.toInt()
            return DvdProxy.rawSubtitleWindow(entry.dvdPlaylist, starts, index, entry.dvdHls.tracks, track,
                if (height == 576 || height == 288) 576 else 480, previous) { start, length ->
                file.readRaw(start, length) { from, to ->
                    cache.read(from, to, 0, entry.sourceSize - 1, owner) { a, b, session ->
                        if (entry.standalone) readStandalone(entry.archiveUrl, a, b, session)
                        else fetchIsoByteRange(entry.archiveUrl, a, b, session)
                    }
                }
            }.also { entry.rawSubtitle = track to it }
        } finally { owner.cancel(); lease.close() }
    }

    private data class ExternalSubtitle(val id: String, val name: String, val bytes: ByteArray)
    @Volatile private var externalSubtitle: ExternalSubtitle? = null

    @ReactMethod
    fun setExternalSubtitle(url: String, name: String?, content: String?, promise: Promise) {
        val id = ArchiveProxyStreams.streamId(url)
        externalSubtitle = if (id != null && name != null && content != null && archiveEntryRegistry[id]?.hls != null)
            ExternalSubtitle(id, name, content.toByteArray()) else null
        promise.resolve(true)
    }

    private data class FolderSubtitle(val name: String, val url: String)
    private val folderSubtitles = ConcurrentHashMap<String, List<FolderSubtitle>>()

    @ReactMethod
    fun registerFolderSubtitles(url: String, candidates: com.facebook.react.bridge.ReadableArray, promise: Promise) {
        ioExecutor.execute {
            try {
                val entry = ArchiveProxyStreams.streamId(url)?.let { archiveEntryRegistry[it] }
                if (entry?.hls == null) {
                    promise.resolve(false)
                    return@execute
                }
                val source = android.net.Uri.parse(entry.archiveUrl)
                val name = source.fragment?.takeIf { it.startsWith("name=") }?.removePrefix("name=")
                    ?: source.lastPathSegment.orEmpty()
                val stem = name.substringBeforeLast('.')
                fun matches(name: String): Boolean {
                    val base = name.substringBeforeLast('.')
                    return stem.isNotEmpty() && name.substringAfterLast('.').lowercase(Locale.ROOT) in setOf("srt", "vtt") &&
                        (base.equals(stem, true) || base.startsWith("$stem.", true) || base.startsWith("$stem - ", true))
                }
                val found = if (source.scheme == "file") {
                    java.io.File(requireNotNull(source.path)).parentFile?.listFiles().orEmpty()
                        .filter { it.isFile && matches(it.name) }.map { FolderSubtitle(it.name, it.toURI().toString()) }
                } else (0 until candidates.size()).mapNotNull { index ->
                    val row = candidates.getMap(index) ?: return@mapNotNull null
                    val title = row.getString("name") ?: return@mapNotNull null
                    val link = row.getString("url") ?: return@mapNotNull null
                    if (matches(title) && android.net.Uri.parse(link).scheme in setOf("http", "https")) FolderSubtitle(title, link) else null
                }
                val subtitles = found.distinctBy { it.url }.sortedBy { it.name }
                synchronized(archiveEntryRegistry) {
                    if (archiveEntryRegistry[entry.id]?.access === entry.access) folderSubtitles[entry.id] = subtitles
                }
                val profile = entry.bluRay
                promise.resolve(found.isEmpty() && profile?.sidecars.isNullOrEmpty() && profile?.streams?.any { it.type == 0x90 } == true)
            } catch (error: Exception) { promise.reject("BLURAY_SIDECARS", error) }
        }
    }

    private fun readFolderSubtitle(sub: FolderSubtitle, session: IsoReadSession): ByteArray {
        val local = android.net.Uri.parse(sub.url)
        val conn = if (local.scheme == "file") null else if (librarySource(sub.url)) {
            ensureVaultSessionReady()
            rangeConnections.open(sub.url, null, session = session)
        } else publicRanges.open(sub.url, null, session = session)
        try {
            val input = conn?.inputStream ?: java.io.File(requireNotNull(local.path)).inputStream()
            return input.use {
                val out = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(16384)
                while (true) {
                    session.checkActive()
                    val n = it.read(buffer)
                    if (n < 0) break
                    if (out.size() + n > 8 * 1024 * 1024) throw java.io.IOException("Subtitle exceeds 8 MiB")
                    out.write(buffer, 0, n)
                }
                out.toByteArray()
            }
        } finally { conn?.let(session::disconnect) }
    }

    private val dvdSubtitles = DvdSubtitleWindows()
    private val dvdChunks = DvdSegmentCache()

    private fun dvdHlsSource(entry: ArchiveEntryTarget, url: String) =
        !entry.standalone && entry.fileName.endsWith(".vob", true) && java.net.URI(url).rawPath.startsWith("/hls/")

    private fun primeDvd(entry: ArchiveEntryTarget, start: Long) {
        dvdChunks.prime(entry.id) { owner ->
            val cache = isoChunkCaches.acquire(entry.archiveUrl, owner, entry.sourceSize)
            cache.prefetchDvd(IsoVirtualFile(checkNotNull(entry.segments), false), start, owner) { from, to, flight ->
                fetchIsoByteRange(entry.archiveUrl, from, to, flight, playbackWindow = true)
            }
        }
    }

    /** Timeline gestures can precede the first HLS request (or seek within a player's buffer).
     * Read the physical blocks for the destination concurrently and retire obsolete speculative I/O. */
    @ReactMethod
    fun seekIsoPlayback(url: String, seconds: Double) {
        val entry = ArchiveProxyStreams.streamId(url)?.let { archiveEntryRegistry[it] } ?: return
        if (entry.archiveFormat != "ISO" || entry.standalone || entry.sourceSize <= 0 || entry.segments == null) return
        val dvd = entry.fileName.endsWith(".vob", true)
        val starts = if (dvd) entry.dvdStartsUs else entry.bluRayStartsUs
        if (starts.size < 2 || !seconds.isFinite()) return
        val result = starts.binarySearch((seconds * 1_000_000).toLong())
        val index = (if (result < 0) -result - 2 else result).coerceIn(0, starts.lastIndex - 1)
        if (dvd) dvdChunks.cancelPrefetch(entry.id)
        val start = if (dvd) entry.dvdPlaylist[index].start else entry.hls!!.segments[index].start
        if (dvd && dvdHlsSource(entry, url)) {
            try { primeDvd(entry, start) }
            catch (error: Exception) { appendDebugLog("ISO_SEEK_PREFETCH", isoFailureDetails(error)) }
            return
        }
        val file = IsoVirtualFile(entry.segments, entry.isBdavM2ts)
        val owner = IsoReadSession()
        val registration = try { ArchiveProxyStreams.registry.register(entry.id, false, true, owner::cancel) }
            catch (_: java.io.InterruptedIOException) { return }
        try {
            val cache = isoChunkCaches.acquire(entry.archiveUrl, owner, entry.sourceSize)
            val fetch = { from: Long, to: Long, session: IsoReadSession ->
                fetchIsoByteRange(entry.archiveUrl, from, to, session, playbackWindow = !dvd)
            }
            val flights = if (dvd) cache.prefetchSeek(file, start, entry.sourceSize, owner, fetch)
                else cache.prefetchPlayback(file, start, entry.sourceSize, owner, seek = true, videoHeight = entry.discVideoHeight, fetch = fetch)
            ioExecutor.execute {
                try { flights.forEach { it.get() } } catch (_: Exception) {
                    // A subsequent demand read can retry an interrupted speculative fetch.
                } finally { registration.close(); owner.cancel() }
            }
        } catch (error: Exception) {
            registration.close()
            owner.cancel()
            appendDebugLog("ISO_SEEK_PREFETCH", isoFailureDetails(error))
        }
    }

    @ReactMethod
    fun prepareArchivePlayback(url: String, promise: Promise) {
        ioExecutor.submit {
            try {
                VideoPlayerModule.preparePlayback(url)
                val source = if (ArchiveProxyStreams.streamId(url) == null) url else {
                    val entry = checkNotNull(archiveEntry(url)) { "Archive registration expired" }
                    ArchiveProxyStreams.reserve(url, entry.access)
                }
                promise.resolve(source)
            } catch (error: Exception) { promise.reject("E_ARCHIVE_PREPARE", "Could not prepare this stream.", error) }
        }
    }

    private fun stopEntry(id: String) {
        dvdChunks.cancelPrefetch(id, "player stopped")
        DvdProxy.stop(id)
        hlsSegments.clear(id)
        archiveEntryRegistry[id]?.let { isoChunkCaches.stopPlayback(it.archiveUrl, it.sourceSize) }
    }

    internal fun bindPlayback(url: String) = ArchiveProxyStreams.bindPlayer(url, ::stopEntry)

    @ReactMethod
    fun stopArchivePlayback(url: String, promise: Promise) {
        ArchiveProxyStreams.stop(url, ::stopEntry)
        promise.resolve(true)
    }

    private external fun nSync(slot: Int, sigSeed: Int): String

    private val pinnedTls by lazy {
        val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        tmf.init(null as KeyStore?)
        val defaultTm = tmf.trustManagers.firstOrNull { it is X509TrustManager } as? X509TrustManager
            ?: throw CertificateException("No default X509TrustManager")

        val androidCaStore = try {
            KeyStore.getInstance("AndroidCAStore").apply { load(null, null) }
        } catch (_: Throwable) {
            null
        }

        val extensions by lazy { android.net.http.X509TrustManagerExtensions(defaultTm) }
        val strictTm = OnyxTrustManager(defaultTm, androidCaStore) { chain, authType, host ->
            extensions.checkServerTrusted(chain, authType, host)
        }

        val sslContext = SSLContext.getInstance("TLS")
        sslContext.init(null, arrayOf<TrustManager>(strictTm), SecureRandom())
        PinnedTls(sslContext.socketFactory, strictTm)
    }

    private fun isSnifferPackageInstalled(): Boolean {
        val blockedPackages = arrayOf(
            "com.reqable.android",
            "com.guoshi.httpcanary",
            "com.guoshi.httpcanary.premium",
            "com.emanuelef.remote_capture",
            "app.greyshirts.sslcapture",
            "com.minhui.networkcapture",
            "org.sandrob.drony",
            "de.robv.android.xposed.installer"
        )
        val pm = reactContext.packageManager
        for (pkg in blockedPackages) {
            try {
                pm.getPackageInfo(pkg, 0)
                return true
            } catch (_: Throwable) {}
        }
        return false
    }

    private fun verifyCertificateAndEnv(): Int {
        try {
            if (Debug.isDebuggerConnected() || Debug.waitingForDebugger()) return 0

            val proxyHost = System.getProperty("http.proxyHost")
            val proxyPort = System.getProperty("http.proxyPort")
            if (!proxyHost.isNullOrBlank() || (!proxyPort.isNullOrBlank() && proxyPort != "-1")) {
                return 0
            }

            if (isSnifferPackageInstalled()) return 0

            val tokens = arrayOf(
                String(charArrayOf('f', 'r', 'i', 'd', 'a')),
                String(charArrayOf('x', 'p', 'o', 's', 'e', 'd')),
                String(charArrayOf('s', 'u', 'b', 's', 't', 'r', 'a', 't', 'e'))
            )
            BufferedReader(FileReader("/proc/self/maps")).use { reader ->
                var line: String?
                while (reader.readLine().also { line = it } != null) {
                    val lower = line!!.lowercase(Locale.ROOT)
                    if (lower.contains(tokens[0]) || lower.contains(tokens[1]) || lower.contains(tokens[2])) {
                        return 0
                    }
                }
            }

            val pkgName = reactContext.packageName
            if (pkgName != "com.gdstream") return 0

            if (!SigningIdentity.trusted(SigningIdentity.installed(reactContext))) return 0

            return 0x5A3C9E71
        } catch (_: Throwable) {
            return 0
        }
    }

    private fun executePinnedPost(
        urlStr: String,
        bodyBytes: ByteArray,
        contentType: String,
        shieldToken: String,
        session: IsoReadSession? = null,
        method: String = "POST",
        redirects: Int = 0
    ): String {
        session?.checkActive()
        if (!WorkerAccess.isWorker(urlStr)) throw java.io.IOException("Invalid library origin")
        val url = URL(urlStr)
        val conn = (url.openConnection(Proxy.NO_PROXY) as HttpURLConnection).apply {
            connectTimeout = if (session != null) 10000 else 12000
            readTimeout = if (session != null) 10000 else 15000
            requestMethod = method
            instanceFollowRedirects = false
            WorkerAccess.authorize(this)
            doInput = true
            doOutput = method == "POST"
            useCaches = session != null && contentType == "application/json"
            setRequestProperty("Content-Type", contentType)
            setRequestProperty("User-Agent", "GDStream-Native-Engine/3.0")
            if (method == "POST") setRequestProperty("X-GD-Shield", shieldToken)
            if (this is HttpsURLConnection) {
                sslSocketFactory = pinnedTls.factory
                hostnameVerifier = HttpsURLConnection.getDefaultHostnameVerifier()
            }
        }

        try {
            session?.track(conn)
            session?.checkActive()
            if (method == "POST") conn.outputStream.use { os ->
                os.write(bodyBytes)
                os.flush()
            }

            val code = conn.responseCode
            if (code in setOf(301, 302, 303, 307, 308)) {
                val location = conn.getHeaderField("Location") ?: throw java.io.IOException("Missing library redirect")
                if (redirects >= 5) throw java.io.IOException("Too many library redirects")
                val next = URL(url, location).toExternalForm()
                val nextMethod = if (code == 307 || code == 308) method else "GET"
                return executePinnedPost(next, bodyBytes, contentType, shieldToken, session, nextMethod, redirects + 1)
            }
            if (session != null && code !in 200..299) throw java.io.IOException("Directory HTTP $code")
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            if (stream == null) return ""
            return BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
        } finally {
            if (session == null) conn.disconnect() else session.disconnect(conn)
        }
    }

    private val directoryReads = ConcurrentHashMap<String, IsoReadSession>()

    @ReactMethod
    fun cancelDirectoryRequest(id: String) {
        directoryReads.remove(id)?.let { session -> ioExecutor.execute { session.cancel("directory timeout") } }
    }

    @ReactMethod
    fun securePostDirectory(path: String, pageIndex: Int, id: String, promise: Promise) {
        val session = IsoReadSession()
        directoryReads[id] = session
        ioExecutor.submit {
            try {
                val seed = verifyCertificateAndEnv()
                if (seed != 0x5A3C9E71) {
                    promise.reject("E_SEC", "Security shield active")
                    return@submit
                }

                val baseUrl = nSync(1, seed)
                val shieldToken = nSync(2, seed)
                if (baseUrl.isEmpty() || shieldToken.isEmpty()) {
                    promise.reject("E_SEC", "Security shield active")
                    return@submit
                }
                cachedShieldToken = shieldToken

                val jsonPayload = "{\"page_index\":$pageIndex}".toByteArray(Charsets.UTF_8)
                val responseText = executePinnedPost(
                    "$baseUrl$path",
                    jsonPayload,
                    "application/json",
                    shieldToken, session
                )

                try {
                    val rootObj = JSONObject(responseText)
                    val dataObj = rootObj.optJSONObject("data")
                    val filesArr = dataObj?.optJSONArray("files")
                    var nextToken = rootObj.optString("nextPageToken", "").takeIf { it.isNotEmpty() && it != "null" }
                        ?: dataObj?.optString("nextPageToken", "")?.takeIf { it.isNotEmpty() && it != "null" }
                        ?: ""

                    var curPage = pageIndex + 1
                    while (filesArr != null && nextToken.isNotEmpty() && curPage < 25) {
                        val nextPayloadObj = JSONObject().apply {
                            put("page_index", curPage)
                            put("page_token", nextToken)
                        }
                        val nextRespText = executePinnedPost(
                            "$baseUrl$path",
                            nextPayloadObj.toString().toByteArray(Charsets.UTF_8),
                            "application/json",
                            shieldToken, session
                        )
                        if (!nextRespText.contains("\"files\"")) throw java.io.IOException("Invalid directory page")
                        val nextRoot = JSONObject(nextRespText)
                        val nextData = nextRoot.optJSONObject("data")
                        val nextFiles = nextData?.optJSONArray("files") ?: throw java.io.IOException("Invalid directory listing")
                        if (nextFiles.length() == 0) break
                        for (i in 0 until nextFiles.length()) {
                            filesArr.put(nextFiles.get(i))
                        }
                        nextToken = nextRoot.optString("nextPageToken", "").takeIf { it.isNotEmpty() && it != "null" }
                            ?: nextData.optString("nextPageToken", "").takeIf { it.isNotEmpty() && it != "null" }
                            ?: ""
                        curPage++
                    }
                    // The merged response retains page one's cursor. Only the final
                    // cursor can establish absence for Continue Watching cleanup.
                    rootObj.put("listingComplete", pageIndex == 0 && nextToken.isEmpty())
                    promise.resolve(rootObj.toString())
                    return@submit
                } catch (_: org.json.JSONException) { throw java.io.IOException("Invalid directory response") }

            } catch (e: Exception) {
                promise.reject("E_NET", e.message ?: "Network error")
            } finally { directoryReads.remove(id, session) }
        }
    }

    @ReactMethod
    fun getVaultConfig(promise: Promise) {
        try {
            val seed = verifyCertificateAndEnv()
            val map = Arguments.createMap()
            val baseUrl = if (seed == 0x5A3C9E71) nSync(1, seed) else ""
            if (seed != 0x5A3C9E71 || baseUrl.isEmpty()) {
                map.putBoolean("s", true)
                map.putString("a", "")
                promise.resolve(map)
                return
            }

            cachedShieldToken = nSync(2, seed)
            map.putBoolean("s", false)
            map.putString("a", baseUrl)
            promise.resolve(map)
        } catch (_: Throwable) {
            promise.reject("E_SYNC", "Calibration error")
        }
    }

    // =========================================================================
    // 📦 NATIVE ZIP / ZIP64 + RAR4 / RAR5 INSPECTOR & 127.0.0.1 STREAMING PROXY
    // =========================================================================

    private fun readUInt16LE(b: ByteArray, off: Int): Int {
        return (b[off].toInt() and 0xFF) or ((b[off + 1].toInt() and 0xFF) shl 8)
    }

    private fun readUInt32LE(b: ByteArray, off: Int): Long {
        return (b[off].toLong() and 0xFFL) or
            ((b[off + 1].toLong() and 0xFFL) shl 8) or
            ((b[off + 2].toLong() and 0xFFL) shl 16) or
            ((b[off + 3].toLong() and 0xFFL) shl 24)
    }

    private fun readInt64LE(b: ByteArray, off: Int): Long {
        return (b[off].toLong() and 0xFFL) or
            ((b[off + 1].toLong() and 0xFFL) shl 8) or
            ((b[off + 2].toLong() and 0xFFL) shl 16) or
            ((b[off + 3].toLong() and 0xFFL) shl 24) or
            ((b[off + 4].toLong() and 0xFFL) shl 32) or
            ((b[off + 5].toLong() and 0xFFL) shl 40) or
            ((b[off + 6].toLong() and 0xFFL) shl 48) or
            ((b[off + 7].toLong() and 0xFFL) shl 56)
    }

    // Reads a RAR 5.0 variable-length integer (vint), returning Pair(value, bytesConsumed)
    private fun readRar5Vint(b: ByteArray, startOff: Int): Pair<Long, Int> {
        var result = 0L
        var shift = 0
        var count = 0
        var idx = startOff
        while (idx < b.size && count < 10) {
            val byteVal = b[idx].toInt() and 0xFF
            result = result or ((byteVal and 0x7F).toLong() shl shift)
            count++
            idx++
            if ((byteVal and 0x80) == 0) break
            shift += 7
        }
        return Pair(result, count)
    }

    private fun ensureVaultSessionReady(session: IsoReadSession? = null) {
        session?.checkActive()
        val seed = verifyCertificateAndEnv()
        if (seed == 0x5A3C9E71) {
            cachedShieldToken = nSync(2, seed)
        }
    }

    private val rangeConnections by lazy {
        RangeConnections(
            headers = { mapOf("User-Agent" to "GDStream-Native-Engine/3.0") },
            configure = { conn ->
                WorkerAccess.authorize(conn)
                if (conn is HttpsURLConnection) {
                    conn.sslSocketFactory = pinnedTls.factory
                    conn.hostnameVerifier = HttpsURLConnection.getDefaultHostnameVerifier()
                }
            },
            configureIsoClient = {
                sslSocketFactory(pinnedTls.factory, pinnedTls.trustManager)
                hostnameVerifier(HttpsURLConnection.getDefaultHostnameVerifier())
            },
        )
    }

    private fun openRangeConnection(urlStr: String, rangeHeader: String?, session: IsoReadSession? = null): HttpURLConnection {
        fun connect() = rangeConnections.open(urlStr, rangeHeader, session = session)
        fun close(conn: HttpURLConnection) = if (session == null) conn.disconnect() else session.disconnect(conn)
        ensureVaultSessionReady(session)
        val revision = WorkerAccess.beforeRange(urlStr)
        var conn = connect()
        val cType = (conn.contentType ?: "").lowercase(Locale.ROOT)
        var code = conn.responseCode
        if (expiredDownloadStatus(code)) return conn
        // Retry once with the latest Firebase token published by the app.
        if (code == 401 || cType.contains("text/html")) {
            val renew = code == 401 && WorkerAccess.isWorker(conn.url.toString())
            close(conn)
            if (renew) WorkerAccess.session.awaitReplacement(revision)
            ensureVaultSessionReady(session)
            conn = connect()
            code = conn.responseCode
        }
        // If cold Worker isolate returned 5xx on direct file path, warm parent folder cache and retry once!
        if (code in 500..504) {
            close(conn)
            try {
                val seed = verifyCertificateAndEnv()
                val baseUrl = if (seed == 0x5A3C9E71) nSync(1, seed) else ""
                if (baseUrl.isNotEmpty() && urlStr.startsWith(baseUrl) && cachedShieldToken.isNotEmpty()) {
                    val relPath = urlStr.removePrefix(baseUrl).substringBefore("?")
                    val parentDir = relPath.substringBeforeLast('/', "/0:") + "/"
                    executePinnedPost(
                        baseUrl + parentDir,
                        "{\"page_index\":0}".toByteArray(Charsets.UTF_8),
                        "application/json",
                        cachedShieldToken, session
                    )
                }
                if (session == null) Thread.sleep(250L) else session.awaitRetry(250L)
            } catch (_: Exception) { session?.checkActive() }
            conn = connect()
        }
        return conn
    }

    private fun readExactBytes(stream: InputStream, maxLen: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16384)
        var total = 0
        while (total < maxLen) {
            val toRead = minOf(buf.size, maxLen - total)
            val r = stream.read(buf, 0, toRead)
            if (r <= 0) break
            out.write(buf, 0, r)
            total += r
        }
        return out.toByteArray()
    }

    private fun fetchRemoteByteRange(archiveUrl: String, start: Long, endInclusive: Long): ByteArray {
        val len = (endInclusive - start + 1L).toInt()
        if (len <= 0) return ByteArray(0)
        val conn = openRangeConnection(archiveUrl, "bytes=$start-$endInclusive")
        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw java.io.IOException("HTTP " + code + " on range " + start + "-" + endInclusive)
            }
            return conn.inputStream.use { stream ->
                if (code == 200 && start > 0L) {
                    var skipLeft = start
                    val skipBuf = ByteArray(16384)
                    while (skipLeft > 0L) {
                        val s = stream.read(skipBuf, 0, minOf(skipBuf.size.toLong(), skipLeft).toInt())
                        if (s <= 0) break
                        skipLeft -= s.toLong()
                    }
                }
                readExactBytes(stream, len)
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun openLibraryIsoRange(url: String, from: Long, to: Long, session: IsoReadSession): HttpURLConnection {
        session.checkActive()
        ensureVaultSessionReady(session)
        val revision = WorkerAccess.beforeRange(url)
        var conn = rangeConnections.openIsoRange(url, from, to, session)
        if (conn.responseCode == 401) {
            session.log("ISO_UPSTREAM_AUTH", "HTTP=401 physical=$from-$to; retrying with current session once")
            val renew = WorkerAccess.isWorker(conn.url.toString())
            session.disconnect(conn)
            if (renew) WorkerAccess.session.awaitReplacement(revision)
            ensureVaultSessionReady(session)
            conn = rangeConnections.openIsoRange(url, from, to, session)
        }
        return conn
    }

    private fun fetchIsoByteRange(isoUrl: String, start: Long, endInclusive: Long,
                                  session: IsoReadSession = IsoReadSession(), cancelWithPlayback: Boolean = true,
                                  playbackWindow: Boolean = false): ByteArray =
        IsoRangeReader.readFully(isoUrl, start, endInclusive, open = { from, to ->
            if (cancelWithPlayback) ArchiveProxyStreams.registry.checkActive()
            openLibraryIsoRange(isoUrl, from, to, session)
        }, session = session, cancelWithPlayback = cancelWithPlayback, playbackWindow = playbackWindow)

    private val publicRanges = RangeConnections({ emptyMap() })
    private fun librarySource(url: String): Boolean {
        val seed = verifyCertificateAndEnv()
        if (seed != 0x5A3C9E71) return false
        val base = java.net.URI(nSync(1, seed))
        val source = URL(url)
        return base.scheme.equals(source.protocol, true) && base.rawAuthority.equals(source.authority, true)
    }

    private fun discSize(url: String, library: Boolean = librarySource(url)): Long {
        val session = IsoReadSession()
        var size: Long? = null
        try {
            IsoRangeReader.readFully(url, 0, 1, open = { from, to ->
                val conn = if (library) openLibraryIsoRange(url, from, to, session)
                    else publicRanges.openIsoRange(url, from, to, session)
                size = conn.getHeaderField("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
                conn
            }, session = session, cancelWithPlayback = false)
            return checkNotNull(size) // readFully validated the 206 and its Content-Range.
        } finally { session.cancel() }
    }

    private fun readStandalone(url: String, start: Long, end: Long, session: IsoReadSession,
                               cancelWithPlayback: Boolean = true, playbackWindow: Boolean = false): ByteArray {
        if (url.startsWith("file:")) return java.io.RandomAccessFile(java.io.File(requireNotNull(android.net.Uri.parse(url).path)), "r").use { file ->
            session.checkActive()
            file.seek(start)
            session.blockBuffer(Math.toIntExact(end - start + 1)).also(file::readFully)
        }
        if (librarySource(url)) return fetchIsoByteRange(url, start, end, session, cancelWithPlayback, playbackWindow)
        return IsoRangeReader.readFully(url, start, end, open = { from, to ->
            publicRanges.openIsoRange(url, from, to, session)
        }, session = session, cancelWithPlayback = cancelWithPlayback, playbackWindow = playbackWindow)
    }

    private fun detectRemoteFileSize(archiveUrl: String): Long {
        val conn = openRangeConnection(archiveUrl, "bytes=0-1")
        try {
            if (expiredDownloadStatus(conn.responseCode)) throw java.io.IOException("Source size probe HTTP ${conn.responseCode}")
            val contentRange = conn.getHeaderField("Content-Range") ?: conn.getHeaderField("content-range") ?: ""
            if (contentRange.contains("/")) {
                val slashVal = contentRange.substringAfterLast("/").trim()
                val parsed = slashVal.toLongOrNull()
                if (parsed != null && parsed > 0L) return parsed
            }
            return conn.getHeaderField("Content-Length")?.toLongOrNull() ?: -1L
        } finally {
            conn.disconnect()
        }
    }

    private val directFiles = LinkedHashMap<String, String>(16, 0.75f, true)
    @Volatile private var loginGeneration = 0L

    // External apps and platform extractors follow redirects themselves. Give them an
    // opaque local range URL and let the existing proxy authenticate only its Worker hop.
    private fun registerDirectFile(url: String): String {
        fun local(id: String, name: String) =
            probeUrl("http://127.0.0.1:${ensureArchiveProxyRunning()}/zip/$id/${android.net.Uri.encode(name)}")
        val name = android.net.Uri.parse(url).lastPathSegment.orEmpty().ifEmpty { "video" }
        val generation = synchronized(directFiles) {
            check(WorkerAccess.authenticated) { "Sign in to access the library" }
            directFiles[url]?.takeIf { archiveEntryRegistry[it] != null }?.let { return local(it, name) }
            loginGeneration
        }
        val size = detectRemoteFileSize(url)
        check(size > 0) { "Could not determine media length" }
        synchronized(directFiles) {
            check(WorkerAccess.authenticated && generation == loginGeneration) { "Session changed" }
            val id = directFiles.getOrPut(url) { java.util.UUID.randomUUID().toString() }
            archiveEntryRegistry.computeIfAbsent(id) { ArchiveEntryTarget(id, url, name, "DIRECT", 0, size, size, 0, dataStartOffset = 0) }
            if (directFiles.size > 128) directFiles.remove(directFiles.keys.first())
            return local(id, name)
        }
    }

    private fun resolveEntryDataStartOffset(entry: ArchiveEntryTarget, range: (Long, Long) -> InputStream): Long {
        if (entry.dataStartOffset >= 0L) return entry.dataStartOffset
        val header = ByteArray(30)
        range(entry.localHeaderOffset, entry.localHeaderOffset + header.lastIndex).use {
            java.io.DataInputStream(it).readFully(header)
        }
        if (readUInt32LE(header, 0) != 0x04034b50L) throw java.io.IOException("Invalid ZIP local file header")
        val offset = entry.localHeaderOffset + 30 + readUInt16LE(header, 26) + readUInt16LE(header, 28)
        entry.dataStartOffset = offset
        return offset
    }

    private fun ensureArchiveProxyRunning(): Int {
        synchronized(archiveProxyLock) {
            archiveProxyServer?.takeUnless { it.isClosed }?.let { return it.localPort }
            val server = ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
            archiveProxyServer = server
            archiveProxyPort = server.localPort
            appendDebugLog("ARCHIVE_PROXY_START", "Listening on 127.0.0.1:$archiveProxyPort")
            Thread {
                try {
                    while (!server.isClosed) {
                        val client = server.accept()
                        ioExecutor.submit { handleArchiveProxyClient(client) }
                    }
                } catch (error: Exception) {
                    if (!server.isClosed) appendDebugLog("ARCHIVE_PROXY_SERVER_ERR", isoFailureDetails(error))
                } finally {
                    try { server.close() } catch (_: java.io.IOException) { }
                    synchronized(archiveProxyLock) {
                        if (archiveProxyServer === server) { archiveProxyServer = null; archiveProxyPort = 0 }
                    }
                    appendDebugLog("ARCHIVE_PROXY_STOP", "Listener closed port=${server.localPort}")
                }
            }.apply { isDaemon = true; name = "GDArchiveProxy" }.start()
            return archiveProxyPort
        }
    }

    // Neutralizes MKV SeekHead Cues (1C 53 BB 6B) & Tags (12 54 C3 67) pointers in the first 8KB of a compressed ZIP stream
    // so ExoPlayer's MatroskaExtractor NEVER aborts playback to seek to the end of a multi-GB compressed archive!
    private fun neutralizeMkvTailSeekPointers(buf: ByteArray, len: Int) {
        val limit = len - 7
        var i = 0
        while (i < limit) {
            if (buf[i] == 0x53.toByte() && buf[i + 1] == 0xAB.toByte() && buf[i + 2] == 0x84.toByte()) {
                val b0 = buf[i + 3]
                val b1 = buf[i + 4]
                val b2 = buf[i + 5]
                val b3 = buf[i + 6]
                val isCues = (b0 == 0x1C.toByte() && b1 == 0x53.toByte() && b2 == 0xBB.toByte() && b3 == 0x6B.toByte())
                val isTags = (b0 == 0x12.toByte() && b1 == 0x54.toByte() && b2 == 0xC3.toByte() && b3 == 0x67.toByte())
                if (isCues || isTags) {
                    buf[i + 3] = 0x53.toByte()
                    buf[i + 4] = 0xAB.toByte()
                    buf[i + 5] = 0x00.toByte()
                    buf[i + 6] = 0x00.toByte()
                }
            }
            i++
        }
    }

    private fun proxyOutput(socket: Socket, clock: ArchiveBridgeLifetime? = null): java.io.OutputStream = object : java.io.OutputStream() {
        private val output = socket.getOutputStream()
        private val counter = HttpBodyCounter()
        override fun write(value: Int) = write(byteArrayOf(value.toByte()), 0, 1)
        override fun write(bytes: ByteArray, offset: Int, length: Int) {
            output.write(bytes, offset, length)
            clock?.transferred(counter.bodyBytes(bytes, offset, length).toLong())
        }
        override fun flush() = output.flush()
    }

    private class ProxyConnection(val socket: Socket) {
        val input = java.io.PushbackInputStream(socket.getInputStream())
        var reusable = false
    }
    private fun handleArchiveProxyClient(socket: Socket) {
        val connection = ProxyConnection(socket)
        try {
            do {
                connection.reusable = false
                handleArchiveProxyRequest(connection)
            } while (connection.reusable && !socket.isClosed)
        } finally { try { socket.close() } catch (_: java.io.IOException) {} }
    }

    private fun handleArchiveProxyRequest(connection: ProxyConnection) {
        val socket = connection.socket
        var requestDetails = "unparsed request"
        var isoFile: IsoVirtualFile? = null
        var isoSession: IsoReadSession? = null
        var clientWatch: IsoClientWatch? = null
        var registration: AutoCloseable? = null
        try {
            socket.soTimeout = 120000
            fun readClientLine(): String? = try {
                val line = java.io.ByteArrayOutputStream()
                while (true) {
                    val byte = connection.input.read()
                    if (byte < 0 || byte == 10) break
                    if (line.size() >= 8192) throw java.io.IOException("Proxy request line too long")
                    line.write(byte)
                }
                if (line.size() == 0) null else line.toString("US-ASCII").trimEnd('\r')
            } catch (e: java.io.IOException) {
                throw IsoClientDisconnected(e)
            }
            val requestLine = readClientLine() ?: return
            val parts = requestLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase(Locale.ROOT)
            val path = parts[1]

            var rangeHeader: String? = null
            var userAgent = "(absent)"
            var closeRequested = false
            while (true) {
                val line = readClientLine() ?: break
                if (line.isEmpty()) break
                if (line.equals("Connection: close", true)) closeRequested = true
                if (line.startsWith("User-Agent:", ignoreCase = true)) userAgent = line.substringAfter(":").trim().take(512)
                if (line.startsWith("Range:", ignoreCase = true)) {
                    // Never let a second Range field silently override the first.
                    rangeHeader = if (rangeHeader == null) line.substringAfter(":").trim() else "multiple"
                }
            }

            fun forbidden() {
                proxyOutput(socket).apply {
                    write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                    flush()
                }
            }

            // Check every request, including OPTIONS and subsequent keep-alive ranges,
            // before reading any metadata or opening an upstream connection.
            val partsPath = path.substringBefore('?').split('/')
            if (partsPath.size != 5 || partsPath.first().isNotEmpty() || !WorkerAccess.session.localAccess) return forbidden()
            val (_, route, entryId, token, resource) = partsPath
            val entry = archiveEntryRegistry[entryId]
            val access = when (route) {
                "zip", "hls" -> entry?.access
                "yt" -> youtubeStreamRegistry[entryId]?.access
                else -> null
            } ?: return forbidden()
            val kind = access.authorize(token) ?: return forbidden()
            val downloading = kind == ProxyAccess.Kind.DOWNLOAD
            appendDebugLog("ARCHIVE_PROXY_REQUEST", "method=$method path=/$route/$entryId/$resource range=${rangeHeader ?: "full"} userAgent=$userAgent")
            if (route == "yt") {
                if (!acceptArchiveRequest(method, rangeHeader, youtubeStreamRegistry[entryId]?.totalSize, proxyOutput(socket))) return
                registration = ArchiveProxyStreams.registry.register("yt:$entryId", false) {
                    try { socket.close() } catch (_: java.io.IOException) { }
                }
                handleYoutubeProxyClient(socket, entryId, method, rangeHeader)
                return
            }
            requestDetails = "method=$method id=$entryId requestedRange=${rangeHeader ?: "full"} userAgent=$userAgent"
            val hls = if (route == "hls" && entry?.archiveFormat == "ISO" && entry.isBdavM2ts)
                entry.hls else null
            val sidecars = entry?.bluRay?.sidecars.orEmpty()
            val picked = externalSubtitle?.takeIf { it.id == entryId }
            val folder = folderSubtitles[entryId].orEmpty()
            val subtitleNames = sidecars.map { it.name } + folder.map { it.name } + listOfNotNull(picked?.name)
            val subIndex = Regex("""sub_(\d+)\.(?:vtt|m3u8)""").matchEntire(resource)?.groupValues?.get(1)?.toIntOrNull()
                ?.takeIf { it in subtitleNames.indices }
            val audioMatch = Regex("audio_([0-9]+)(?:\\.m3u8|_seg_[0-9]+\\.ts)").matchEntire(resource)
            val audioPid = audioMatch?.groupValues?.get(1)?.toIntOrNull()
            val hlsSegment = Regex("(?:audio_[0-9]+_)?seg_([0-9]+)\\.ts").matchEntire(resource)?.groupValues?.get(1)?.toIntOrNull()
            val dvdMuxed = path.substringAfter('?', "").split('&').any { it == "muxed=1" } ||
                isVlcUserAgent(userAgent)
            val dvdResource = if (route == "hls" && entry?.archiveFormat == "ISO" && entry.dvdPlaylist.isNotEmpty())
                entry.dvdHls.resource(resource, entry.dvdPlaylist.size, dvdMuxed) else null
            val dvd = dvdResource != null
            val dvdIndex = dvdResource?.index
            val validPath = if (dvd) true else if (route == "hls") hls != null &&
                (audioMatch == null || hls.audio.any { it.pid == audioPid }) &&
                (subIndex != null || resource in listOf("index.m3u8", "video.m3u8") || audioPid != null && resource.endsWith(".m3u8") ||
                    hlsSegment != null && hlsSegment in hls.segments.indices)
                else entry != null && archiveFilenameMatches(resource, entry.fileName, entry.archiveFormat == "ISO" && entry.isBdavM2ts)
            if (entry == null || !validPath) {
                appendDebugLog("ARCHIVE_PROXY_STATUS", "$requestDetails HTTP=404 filename or stream registration mismatch")
                val out = proxyOutput(socket)
                out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".toByteArray())
                out.flush()
                return
            }

            val offline = downloading && entry.isBdavM2ts && route == "zip" && path.substringAfter('?', "") == "offline=m2ts"
            val responseSize = when {
                route == "hls" -> null
                offline -> entry.compressedSize
                else -> entry.uncompressedSize
            }
            val reuseOptions = entry.archiveFormat == "ISO" && !closeRequested
            if (!acceptArchiveRequest(method, rangeHeader, responseSize, proxyOutput(socket), reuseOptions)) {
                connection.reusable = method == "OPTIONS" && reuseOptions
                return
            }
            val isoPlayback = entry.archiveFormat == "ISO" && !offline
            val playbackRange = if (route == "zip" && method == "GET") try {
                HttpByteRange.parse(rangeHeader, entry.uncompressedSize)
            } catch (_: java.io.IOException) { null } else null
            val secondaryProbe = userAgent.contains("GDStream/2.0", ignoreCase = true)
            val primary = playbackRange != null && primaryArchiveRead(playbackRange, entry.uncompressedSize, userAgent, isoPlayback)
            val clock = if (kind == ProxyAccess.Kind.PLAYBACK) ArchiveProxyStreams.transferClock(entryId, token) else null
            val reconnect = isoPlayback && entry.isBdavM2ts && clock != null && !secondaryProbe && method == "GET"
            val session = IsoReadSession(cancelOrphanedReads = isoPlayback && primary, allowRangeReconnect = reconnect)
            isoSession = session
            registration = (if (downloading) offlineStreams else ArchiveProxyStreams.registry).register(entry.id, primary, !downloading && isPlaybackUserAgent(userAgent)) { reason ->
                session.cancel(reason, ioExecutor)
                ioExecutor.execute { try { socket.close() } catch (_: java.io.IOException) { } }
            }
            // Close the gap between initial authorization and socket registration.
            if (archiveEntryRegistry[entryId]?.access !== access || access.authorize(token) != kind ||
                !WorkerAccess.session.localAccess) return forbidden()
            session.checkActive()
            // prepare() cancels already registered sockets. Check after registration to
            // also catch extractor requests that arrived concurrently with the handoff.
            if (!offline && userAgent == MEDIA_PROBE_USER_AGENT && ArchiveProxyStreams.ownsEntry(entry.id)) {
                val out = proxyOutput(socket)
                out.write("HTTP/1.1 409 Conflict\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                out.flush()
                return
            }
            val totalSize = entry.uncompressedSize
            val mimeType = when {
                entry.fileName.endsWith(".mp4", ignoreCase = true) ||
                entry.fileName.endsWith(".m4v", ignoreCase = true) -> "video/mp4"
                entry.fileName.endsWith(".m2ts", ignoreCase = true) ||
                entry.fileName.endsWith(".ts", ignoreCase = true) -> "video/mp2t"
                entry.fileName.endsWith(".vob", ignoreCase = true) -> "video/mpeg"
                entry.fileName.endsWith(".webm", ignoreCase = true) -> "video/webm"
                else -> "video/x-matroska"
            }

            val out = BufferedOutputStream(proxyOutput(socket, clock), 65536)
            if (entry.archiveFormat == "ISO" || (!downloading && primary && userAgent.equals("GDStream", true))) {
                clientWatch = IsoClientWatch(socket, session, ioExecutor, connection.input)
            }
            if (entry.archiveFormat == "ISO") {
                session.log("ISO_PROXY_SOURCE", "$requestDetails url=${safeStreamUrl(entry.archiveUrl)}")
                val file = IsoVirtualFile(entry.segments ?: throw java.io.IOException("Missing ISO extent map"), entry.isBdavM2ts)
                isoFile = file
                if (file.rawSize != entry.compressedSize || file.size != totalSize) {
                    throw java.io.IOException("Inconsistent ISO stream length")
                }
                val externalTs = hls != null || entry.isBdavM2ts && resource.endsWith(".ts", true) &&
                    !userAgent.contains("GDStream", ignoreCase = true)
                val isoChunkCache = isoChunkCaches.acquire(entry.archiveUrl, session, entry.sourceSize)
                val streams = entry.bluRay?.streams.orEmpty()
                fun upstream(from: Long, to: Long, owner: IsoReadSession): ByteArray =
                    if (entry.standalone) readStandalone(entry.archiveUrl, from, to, owner)
                    else fetchIsoByteRange(entry.archiveUrl, from, to, owner)
                fun playbackFetch(from: Long, to: Long, owner: IsoReadSession): ByteArray =
                    if (entry.standalone) readStandalone(entry.archiveUrl, from, to, owner, playbackWindow = true)
                    else fetchIsoByteRange(entry.archiveUrl, from, to, owner, playbackWindow = true)
                val hlsPlayerGet = hlsSegment != null && method == "GET" && !secondaryProbe
                val dvdWindow = dvd && !entry.standalone && entry.sourceSize > 0 && method == "GET"
                val discWindow = entry.isBdavM2ts && primary && entry.sourceSize > 0
                val discHlsBytes = if (hls != null && hlsPlayerGet && !entry.standalone && entry.sourceSize > 0)
                    isoChunkCache.discHlsBytes(file, entry.discVideoHeight) else null
                // A bounded retry must use the same block geometry as its open-ended TS request.
                val externalBlocks = if (reconnect && hls == null && !entry.standalone && entry.sourceSize > 0)
                    isoChunkCache.discPlaybackBytes(file, entry.discVideoHeight) else discHlsBytes
                fun cachedFetch(start: Long, end: Long, owner: IsoReadSession): ByteArray {
                    if (externalBlocks != null) return isoChunkCache.read(start, end, 0, entry.sourceSize - 1,
                        owner, externalBlocks, ::playbackFetch)
                    // DVD demand and lookahead must agree on the key for a partial VOB block.
                    val extent = if (entry.sourceSize > 0 && !dvdWindow) 0L to entry.sourceSize
                        else entry.segments!!.first { (offset, length) -> offset >= 0 && start >= offset && end < offset + length }
                    return isoChunkCache.read(start, end, extent.first, extent.first + extent.second - 1, owner,
                        fetch = if (hlsPlayerGet || discWindow || dvdWindow) ::playbackFetch else ::upstream)
                }
                fun hlsAvc(owner: IsoReadSession): StandaloneBdav.Avc? = try {
                    entry.hlsAvc { length -> isoChunkCache.readProbe(0, length - 1L, owner, ::playbackFetch) }
                } catch (error: java.io.IOException) {
                    owner.checkActive()
                    appendDebugLog("BDAV_PROBE", "Opening AVC probe failed: ${isoFailureDetails(error)}")
                    null
                }
                fun fetch(start: Long, end: Long) = cachedFetch(start, end, session)
                fun rawTs(start: Long, length: Int) = file.read(start, length, ::fetch)
                val program by lazy {
                    entry.program { rawTs(0, minOf(file.size / 188, 16384).toInt() * 188) }
                }
                val renditionStreams by lazy { mergeBluRayStreams(streams + program.streams) }
                fun readTs(start: Long, length: Int): ByteArray {
                    if (!externalTs) return rawTs(start, length)
                    val windowStart = ((start / 188 - 64).coerceAtLeast(0)) * 188
                    val windowEnd = minOf(file.size, ((start + length + 187) / 188 + 64) * 188)
                    val bytes = rawTs(windowStart, (windowEnd - windowStart).toInt())
                    val videoOnly = hls != null && hls.audio.isNotEmpty() && audioPid == null
                    ExternalTsPmt.patch(bytes, if (videoOnly) renditionStreams else streams, videoOnly = videoOnly)
                    val offset = (start - windowStart).toInt()
                    return bytes.copyOfRange(offset, offset + length)
                }
                val complete = if (dvd) {
                    val body = if (dvdIndex == null) entry.dvdHls.playlist(checkNotNull(dvdResource), entry.dvdPlaylist) else try {
                        val trackPid = dvdResource.pid
                        val subtitle = dvdResource.subtitle
                        val renditionPid = subtitle?.let { DvdStreams.SUBTITLE_PID + it } ?: trackPid
                        val muxed = dvdChunks.segment(entry.id, dvdIndex, entry.dvdPlaylist.lastIndex, session, method == "GET",
                            entry.dvdHls.multivariant, renditionPid.takeUnless { it == entry.dvdHls.tracks.videoPid },
                            readAhead = if (!dvdWindow) null else { owner ->
                                isoChunkCache.prefetchDvd(file, entry.dvdPlaylist[dvdIndex].start, owner, ::playbackFetch)
                            }) { index, owner, sequence ->
                            fun read(from: Long, to: Long) = cachedFetch(from, to, owner)
                            val segment = entry.dvdPlaylist[index]
                            val estimate = entry.standalone || entry.dvdSegments.isEmpty()
                            fun cut(offset: Long): Long? {
                                if (!estimate) return offset
                                return DvdProxy.navBoundary(file, offset, ::read) ?: if (entry.standalone) null
                                    else throw java.io.IOException("Missing DVD navigation pack at title offset $offset")
                            }
                            val start = cut(segment.start) ?: segment.start
                            val nextVobu = cut(segment.end)
                            val data = file.readRaw(start, Math.toIntExact((nextVobu ?: segment.end) - start), ::read)
                            val encode = {
                                DvdProxy.transcode(data, checkNotNull(entry.resolvedInfo), checkNotNull(entry.dvdEncoder),
                                    owner, entry.id, sequence, index, nextVobu != null, index == entry.dvdPlaylist.lastIndex,
                                    segment.discontinuity, start, entry.dvdStartsUs[index], { pos, limit ->
                                        file.readRaw(pos, minOf(file.rawSize - pos, limit.toLong()).coerceAtLeast(0).toInt(), ::read)
                                    }) {
                                    entry.dvdSequenceHeader ?: DvdProxy.sequenceHeader(data) ?: DvdProxy.sequenceHeader(
                                        // Older title indexes may lack the decoder header. Read only its
                                        // metadata slice when the destination GOP cannot initialize itself.
                                        file.readRaw(0, minOf(file.size, 512L * 1024).toInt()) { from, to ->
                                            isoChunkCache.readProbe(from, to, owner, ::upstream)
                                        }
                                    )?.also { entry.dvdSequenceHeader = it }
                                }.also { encoded ->
                                    if (entry.dvdHls.tracks.subtitles.isNotEmpty()) dvdSubtitles.put(entry.id, index, encoded.subtitles)
                                }
                            }
                            encode
                        }
                        when {
                            subtitle != null -> DvdSubtitleOcr().use { ocr ->
                                // Cold and out-of-order subtitle requests can miss an SPU first
                                // transmitted before this encoder window. Recover it on the source clock.
                                val window = if (muxed.subtitles.cues.any { it.track == subtitle }) muxed.subtitles else
                                    rawDvdSubtitles(entry, subtitle, entry.dvdStartsUs[dvdIndex]) ?: muxed.subtitles
                                window.webVtt(subtitle, muxed.firstVideoPts) { cue ->
                                    session.checkActive()
                                    ocr.recognize(cue)
                                }.also { text ->
                                    appendDebugLog("DVD_SUB_VTT", "track=$subtitle segment=$dvdIndex pts=${muxed.firstVideoPts} " +
                                        "pictures=${window.cues.count { it.track == subtitle }} bytes=${text.size}")
                                }
                            }
                            trackPid != null -> entry.dvdHls.rendition(muxed.bytes, trackPid, dvdIndex)
                            else -> muxed.bytes
                        }
                    } catch (error: java.io.IOException) {
                        session.checkActive()
                        appendDebugLog("DVD_SEG_ERR", "seg=$dvdIndex ${isoFailureDetails(error)}")
                        out.write("HTTP/1.1 ${isoProxyErrorStatus(error)}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                        out.flush()
                        return
                    }
                    IsoVirtualFile(listOf(0L to body.size.toLong()), false).serve(method, rangeHeader,
                        when {
                            dvdIndex == null -> "application/vnd.apple.mpegurl"
                            dvdResource.subtitle != null -> "text/vtt"
                            else -> "video/MP2T"
                        }, out, ioExecutor, session) { start, length ->
                        body.copyOfRange(start.toInt(), start.toInt() + length)
                    }
                } else if (offline) {
                    val raw = IsoVirtualFile(entry.segments!!, false)
                    raw.serve(method, rangeHeader, "video/MP2T", out, ioExecutor, session, maxReadBytes = 192 * 4096) { start, length ->
                        ExternalTsPmt.readM2ts(start, length, raw.size, streams) { from, count ->
                            raw.readRaw(from, count) { first, last ->
                                fetchIsoByteRange(entry.archiveUrl, first, last, session, cancelWithPlayback = false)
                            }
                        }
                    }
                } else if (hls == null) {
                    val direct = entry.standalone && entry.isBdavM2ts
                    if (!discWindow && !entry.standalone && primary && playbackRange.start > 0 && entry.sourceSize > 0) {
                        isoChunkCache.prefetchSeek(file, playbackRange.start, entry.sourceSize, session, ::upstream)
                    }
                    var first = true
                    val internalDisc = discWindow && kind == ProxyAccess.Kind.PLAYBACK && userAgent.equals("GDStream", true)
                    DiscScheduling.playback(internalDisc) {
                        file.serve(method, rangeHeader, "video/MP2T".takeIf { entry.isBdavM2ts } ?: mimeType,
                            out, ioExecutor, session, entry.bluRay?.durationUs ?: 0L,
                            maxReadBytes = if (discWindow) 188 * 4096 else if (direct) 188 * 320 else IsoChunkCache.BLOCK_BYTES,
                            firstReadBytes = if (entry.isBdavM2ts) 188 * 8 else IsoChunkCache.BLOCK_BYTES,
                            pipelineDepth = if (direct || discWindow) 1 else IsoRangeReader.MAX_CONCURRENT_READS) { start, length ->
                            DiscScheduling.playback(internalDisc) {
                                if (discWindow) {
                                    isoChunkCache.prefetchPlayback(file, start, entry.sourceSize, session, seek = first,
                                        videoHeight = entry.discVideoHeight, fetch = ::playbackFetch)
                                    first = false
                                }
                                readTs(start, length)
                            }
                        }
                    }
                } else if (hlsSegment == null) {
                    val vtt = subIndex != null && resource.endsWith(".vtt")
                    val playlist = when {
                        subIndex != null && vtt -> {
                            val bytes = if (subIndex == sidecars.size + folder.size) checkNotNull(picked).bytes
                            else if (subIndex >= sidecars.size) readFolderSubtitle(folder[subIndex - sidecars.size], session) else {
                                val sub = IsoVirtualFile(sidecars[subIndex].extents, false)
                                require(sub.size in 1..8L * 1024 * 1024)
                                sub.readRaw(0, sub.size.toInt(), ::fetch)
                            }
                            val head = rawTs(0, minOf(file.size, BluRayHls.IO_BYTES.toLong()).toInt())
                            val videoPid = renditionStreams.firstOrNull { it.video }?.pid ?: 0x1011
                            hls.subtitleBytes(bytes, BluRayHls.firstVideoPts(head, videoPid))
                        }
                        subIndex != null -> hls.subtitlePlaylist(subIndex)
                        resource == "index.m3u8" -> hls.master(subtitleNames, hlsAvc(session))
                        else -> hls.playlist(audioPid)
                    }
                    IsoVirtualFile(listOf(0L to playlist.size.toLong()), false).serve(method, rangeHeader,
                        if (vtt) "text/vtt" else "application/vnd.apple.mpegurl", out, ioExecutor, session) { start, length ->
                        playlist.copyOfRange(start.toInt(), start.toInt() + length)
                    }
                } else {
                    val segment = hls.segments[hlsSegment]
                    val defaultPid = hls.audio.firstOrNull()?.pid
                    val primaryRendition = audioPid == null || audioPid == defaultPid
                    // An alternate or trailing default audio GET must not seek the video window.
                    val videoRequest = hlsPlayerGet && audioPid == null
                    val seek = videoRequest && hls.videoSeek(hlsSegment)
                    // An open range from zero can be fulfilled as a complete 200 response before
                    // the final size is known. Bounded and suffix requests retain exact 206 semantics.
                    val fullGet = method == "GET" && (rangeHeader == null || rangeHeader.equals("bytes=0-", true))
                    if (discHlsBytes != null && videoRequest) {
                        isoChunkCache.prefetchDiscHls(entry.id, file, segment.start, entry.sourceSize,
                            entry.discVideoHeight, seek, ::playbackFetch)
                    }
                    fun requestBlocks() {
                        if (discHlsBytes == null && hlsPlayerGet && entry.sourceSize > 0) {
                            isoChunkCache.requestHlsSegment(file, segment.start, segment.end, entry.sourceSize, session, seek,
                                ::playbackFetch)
                        }
                    }
                    fun writeAudio(pid: Int, output: java.io.OutputStream) {
                        val header = hls.prefix(program, renditionStreams, pid)
                        val type = renditionStreams.firstOrNull { it.pid == pid }?.type ?: 0
                        if (hls.transcodes(pid)) {
                            output.write(header)
                            output.flush()
                            val ac3 = StandaloneBdav.ac3Segment(segment, program.prefix(renditionStreams, pid, false),
                                header, pid, file.size, reactContext.cacheDir, session, ::rawTs)
                            output.write(ac3, header.size, ac3.size - header.size)
                        } else segment.demuxAudio(header, pid, type, file.size, null, output, ::rawTs)
                    }
                    if (defaultPid != null && primaryRendition) {
                        hlsSegments.open(entry.id, hlsSegment, hls.segments.lastIndex, audioPid != null, hlsPlayerGet,
                            session, reactContext.cacheDir, ioExecutor, ::requestBlocks) { index, owner, video, audio ->
                            fun read(pos: Long, count: Int) = file.read(pos, count, { a, b -> cachedFetch(a, b, owner) }) { _, _ -> }
                            val psi = entry.program { read(0, minOf(file.size / 188, 16384).toInt() * 188) }
                            val tracks = mergeBluRayStreams(streams + psi.streams)
                            hls.demux(index, psi, tracks, hlsAvc(owner), file.size, video, audio, ::read) { dts, header, pid ->
                                FfmpegBridge.ac3(dts, header, pid, reactContext.cacheDir, owner)
                            }
                        }.use { body ->
                            if (fullGet) serveChunkedHls(out, session, body::stream)
                            else IsoVirtualFile(listOf(0L to body.size()), false).serve(method, rangeHeader, "video/MP2T",
                                out, ioExecutor, session, maxReadBytes = BluRayHls.IO_BYTES, read = body::read)
                        }
                    } else if (audioPid != null) {
                        requestBlocks()
                        if (fullGet) serveChunkedHls(out, session) { writeAudio(audioPid, it) }
                        else {
                            val audio = java.io.ByteArrayOutputStream().also { writeAudio(audioPid, it) }.toByteArray()
                            IsoVirtualFile(listOf(0L to audio.size.toLong()), false).serve(method, rangeHeader, "video/MP2T",
                                out, ioExecutor, session) { start, length -> audio.copyOfRange(start.toInt(), start.toInt() + length) }
                        }
                    } else {
                        requestBlocks()
                        val prefix = hls.prefix(program, renditionStreams, null)
                        val (video, header) = hlsAvc(session)?.videoSegment(segment, prefix, file.size, ::rawTs)
                            ?: (segment to prefix)
                        val size = video.size(header)
                        IsoVirtualFile(listOf(0L to size), false).serve(method, rangeHeader, "video/MP2T",
                            out, ioExecutor, session, maxReadBytes = BluRayHls.IO_BYTES) { start, length ->
                                video.read(header, start, length, ::readTs)
                            }
                    }
                }
                connection.reusable = complete && !closeRequested
                return
            }

            val range = HttpByteRange.parse(if (method == "HEAD") null else rangeHeader, totalSize)
            if (method == "HEAD") {
                out.write("HTTP/1.1 200 OK\r\nContent-Type: $mimeType\r\nAccept-Ranges: bytes\r\nContent-Length: $totalSize\r\nConnection: close\r\n\r\n".toByteArray(StandardCharsets.US_ASCII))
                out.flush()
                return
            }

            val deflated = entry.archiveFormat == "ZIP" && entry.compressionMethod == 8
            if (entry.compressionMethod != 0 && !deflated) {
                out.write("HTTP/1.1 415 Unsupported Media Type\r\nContent-Length: 0\r\n\r\n".toByteArray())
                out.flush()
                return
            }
            if (deflated && range.start > 16L * 1024 * 1024) {
                out.write("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */$totalSize\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                out.flush()
                return
            }
            fun rangeInput(from: Long, to: Long): InputStream =
                ArchiveRangeInput(from, to, userAgent == MEDIA_PROBE_USER_AGENT, session) { first, last ->
                    openRangeConnection(entry.archiveUrl, "bytes=$first-$last", session)
                }
            val inflater = if (deflated) Inflater(true) else null
            try {
                serveArchiveRange(out, range, totalSize, mimeType, session, { bytes, count, sent ->
                    if (deflated && range.start == 0L && sent < 65536L) neutralizeMkvTailSeekPointers(bytes, count)
                }) {
                    val start = resolveEntryDataStartOffset(entry, ::rangeInput)
                    if (inflater == null) rangeInput(start + range.start, start + range.end)
                    else {
                        val compressed = if (range.end < 2L * 1024 * 1024)
                            minOf(entry.compressedSize, range.end + 1 + 262144) else entry.compressedSize
                        InflaterInputStream(rangeInput(start, start + compressed - 1), inflater, 65536).also {
                            it.discard(range.start, session)
                        }
                    }
                }
            } finally { inflater?.end() }
        } catch (_: IsoClientDisconnected) {
            // Client aborted while sending its request, before an upstream read began.
        } catch (e: Exception) {
            if (isoSession?.isCancelled == true) return
            val mapping = if (e is IsoProxyReadException && e.count > 0) isoFile?.physicalRanges(e.start, e.count) else null
            val upstream = e.isoRangeFailure()
            // HLS can read PSI or build a rendition before IsoVirtualFile.serve commits headers.
            if (upstream != null && e !is IsoProxyReadException) {
                val out = proxyOutput(socket)
                out.write("HTTP/1.1 ${isoProxyErrorStatus(e)}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                out.flush()
            }
            appendDebugLog("ARCHIVE_PROXY_ERR", "$requestDetails mappedPhysical=${mapping ?: "unavailable"} upstreamHTTP=${upstream?.status ?: "unavailable"} ${isoFailureDetails(e)}")
        } finally {
            clientWatch?.close()
            // Finish the local response before upstream cleanup can contend with an HTTP reader.
            if (!connection.reusable) try { socket.close() } catch (_: Throwable) {}
            isoSession?.cancel()
            registration?.close()
        }
    }

    private fun parseRar5ArchiveEntries(archiveUrl: String, totalSize: Long, port: Int): List<JSONObject> {
        val mediaExtensions = listOf(".mkv", ".mp4", ".avi", ".mov", ".m4v", ".webm", ".ts", ".m2ts")
        val items = ArrayList<JSONObject>()
        var offset = 8L // Skip 8-byte RAR5 signature
        var hops = 0

        while (offset + 10L < totalSize && hops < 250) {
            hops++
            val readEnd = minOf(totalSize - 1L, offset + 511L)
            val buf = fetchRemoteByteRange(archiveUrl, offset, readEnd)
            if (buf.size < 8) break

            val (headerSize, hsLen) = readRar5Vint(buf, 4)
            val hdrStart = 4 + hsLen
            if (headerSize <= 0L || headerSize > 65536L) break

            val fullHdrBytes = if (hdrStart + headerSize.toInt() <= buf.size) {
                buf
            } else {
                fetchRemoteByteRange(archiveUrl, offset, minOf(totalSize - 1L, offset + hdrStart + headerSize - 1L))
            }

            var p = hdrStart
            val (headerType, htLen) = readRar5Vint(fullHdrBytes, p); p += htLen
            val (headerFlags, hfLen) = readRar5Vint(fullHdrBytes, p); p += hfLen

            if ((headerFlags and 0x0001L) != 0L) {
                val (_, esLen) = readRar5Vint(fullHdrBytes, p); p += esLen
            }
            var dataSize = 0L
            if ((headerFlags and 0x0002L) != 0L) {
                val (ds, dsLen) = readRar5Vint(fullHdrBytes, p); dataSize = ds; p += dsLen
            }

            if (headerType == 5L) break // End of archive header

            val dataStartOffset = offset + hdrStart.toLong() + headerSize

            if (headerType == 2L) { // File header
                val (fileFlags, ffLen) = readRar5Vint(fullHdrBytes, p); p += ffLen
                val (unpackedSize, usLen) = readRar5Vint(fullHdrBytes, p); p += usLen
                val (_, atLen) = readRar5Vint(fullHdrBytes, p); p += atLen
                if ((fileFlags and 0x0002L) != 0L) p += 4 // mtime
                if ((fileFlags and 0x0004L) != 0L) p += 4 // crc32
                val (compInfo, ciLen) = readRar5Vint(fullHdrBytes, p); p += ciLen
                val (_, hoLen) = readRar5Vint(fullHdrBytes, p); p += hoLen
                val (nameLen, nlLen) = readRar5Vint(fullHdrBytes, p); p += nlLen

                val nLen = nameLen.toInt()
                if (nLen > 0 && p + nLen <= fullHdrBytes.size) {
                    val fullEntryName = String(fullHdrBytes, p, nLen, StandardCharsets.UTF_8).replace('\\', '/')
                    val baseName = fullEntryName.substringAfterLast('/')
                    val lowerName = baseName.lowercase(Locale.ROOT)
                    val isDir = (fileFlags and 0x0001L) != 0L
                    val method = ((compInfo ushr 7) and 0x07L).toInt() // 0 = STORE

                    if (!isDir && unpackedSize > 0L && mediaExtensions.any { lowerName.endsWith(it) }) {
                        val target = registerMember(ArchiveEntryTarget(
                            id = "",
                            sourceSize = totalSize,
                            archiveUrl = archiveUrl,
                            fileName = baseName,
                            archiveFormat = "RAR",
                            compressionMethod = method,
                            compressedSize = dataSize,
                            uncompressedSize = unpackedSize,
                            localHeaderOffset = offset,
                            dataStartOffset = dataStartOffset
                        ), fullEntryName)
                        val entryId = target.id
                        val safeName = URLEncoder.encode(baseName, "UTF-8").replace("+", "%20")
                        val streamUrl = "http://127.0.0.1:$port/zip/$entryId/${target.access.probeToken()}/$safeName"

                        items.add(JSONObject().apply {
                            put("id", entryId)
                            put("name", baseName)
                            put("archiveEntryPath", fullEntryName)
                            put("archiveEntryOffset", target.localHeaderOffset.toString())
                            put("archiveFormat", "RAR")
                            put("size", unpackedSize.toString())
                            put("mimeType", if (lowerName.endsWith(".mp4") || lowerName.endsWith(".m4v")) "video/mp4" else "video/x-matroska")
                            put("link", streamUrl)
                            put("isZipEntry", true)
                            put("zipCompression", if (method == 0) "STORE" else "RAR_COMPRESSED")
                        })
                    }
                }
            }

            val nextOffset = dataStartOffset + dataSize
            if (nextOffset <= offset) break
            offset = nextOffset
        }
        return items
    }

    // Hop across RAR 4.x block headers via tiny Range reads (Works even if .rar was renamed to .zip!)
    private fun parseRar4ArchiveEntries(archiveUrl: String, totalSize: Long, port: Int): List<JSONObject> {
        val mediaExtensions = listOf(".mkv", ".mp4", ".avi", ".mov", ".m4v", ".webm", ".ts", ".m2ts")
        val items = ArrayList<JSONObject>()
        var offset = 7L // Skip 7-byte RAR4 signature
        var hops = 0

        while (offset + 7L < totalSize && hops < 250) {
            hops++
            val readEnd = minOf(totalSize - 1L, offset + 511L)
            val buf = fetchRemoteByteRange(archiveUrl, offset, readEnd)
            if (buf.size < 7) break

            val headType = buf[2].toInt() and 0xFF
            val headFlags = readUInt16LE(buf, 3)
            val headSize = readUInt16LE(buf, 5)
            if (headSize < 7 || headType == 0x7B) break

            var addSize = 0L
            if ((headFlags and 0x8000) != 0 && buf.size >= 11) {
                addSize = readUInt32LE(buf, 7)
            }

            if (headType == 0x74 && buf.size >= 32) { // File Header
                var packSize = readUInt32LE(buf, 7)
                var unpSize = readUInt32LE(buf, 11)
                val method = buf[25].toInt() and 0xFF // 0x30 = STORE
                val nameSize = readUInt16LE(buf, 26)
                var nameOffset = 32

                if ((headFlags and 0x0100) != 0 && buf.size >= 40) {
                    val highPack = readUInt32LE(buf, 32)
                    val highUnp = readUInt32LE(buf, 36)
                    packSize = packSize or (highPack shl 32)
                    unpSize = unpSize or (highUnp shl 32)
                    nameOffset = 40
                }
                addSize = packSize

                if (nameSize > 0 && nameOffset + nameSize <= buf.size) {
                    val rawNameStr = String(buf, nameOffset, nameSize, StandardCharsets.UTF_8)
                        .substringBefore('\u0000')
                        .replace('\\', '/')
                    val baseName = rawNameStr.substringAfterLast('/')
                    val lowerName = baseName.lowercase(Locale.ROOT)
                    val isDir = (headFlags and 0x00E0) == 0x00E0
                    val normMethod = if (method == 0x30) 0 else method
                    val dataStartOffset = offset + headSize.toLong()

                    if (!isDir && unpSize > 0L && mediaExtensions.any { lowerName.endsWith(it) }) {
                        val target = registerMember(ArchiveEntryTarget(
                            id = "",
                            sourceSize = totalSize,
                            archiveUrl = archiveUrl,
                            fileName = baseName,
                            archiveFormat = "RAR",
                            compressionMethod = normMethod,
                            compressedSize = packSize,
                            uncompressedSize = unpSize,
                            localHeaderOffset = offset,
                            dataStartOffset = dataStartOffset
                        ), rawNameStr)
                        val entryId = target.id
                        val safeName = URLEncoder.encode(baseName, "UTF-8").replace("+", "%20")
                        val streamUrl = "http://127.0.0.1:$port/zip/$entryId/${target.access.probeToken()}/$safeName"

                        items.add(JSONObject().apply {
                            put("id", entryId)
                            put("name", baseName)
                            put("archiveEntryPath", rawNameStr)
                            put("archiveEntryOffset", target.localHeaderOffset.toString())
                            put("archiveFormat", "RAR")
                            put("size", unpSize.toString())
                            put("mimeType", if (lowerName.endsWith(".mp4") || lowerName.endsWith(".m4v")) "video/mp4" else "video/x-matroska")
                            put("link", streamUrl)
                            put("isZipEntry", true)
                            put("zipCompression", if (normMethod == 0) "STORE" else "RAR_COMPRESSED")
                        })
                    }
                }
            }

            val nextOffset = offset + headSize.toLong() + addSize
            if (nextOffset <= offset) break
            offset = nextOffset
        }
        return items
    }

    private val isoDiskCache by lazy { IsoIndexDiskCache(java.io.File(reactContext.cacheDir, "iso-index"), java.io.File(reactContext.filesDir, "iso-index")) }

    private val zipDiskCache by lazy {
        // Do not parse the unbounded legacy index. The source archive is unchanged.
        java.io.File(reactContext.filesDir, "gdstream_zip_index_v2.json").delete()
        ZipIndexCache(java.io.File(reactContext.cacheDir, "archive-index"))
    }
    private val zipInflightMap = ConcurrentHashMap<String, MutableList<Promise>>()

    /** Resolve history aliases from local indexes without opening/scanning the disc or starting playback. */
    @ReactMethod
    fun getArchiveWatchAliases(url: String, size: Double, promise: Promise) {
        ioExecutor.submit {
            try {
                val aliases = linkedSetOf(url, url.substringBefore('#'))
                archiveEntryRegistry.values.filter { it.archiveFormat == "ISO" && it.archiveUrl.substringBefore('#') == url.substringBefore('#') }
                    .forEach { aliases.add(it.id); aliases.add(it.fileName) }
                val blobs = listOfNotNull(isoDiskCache.get(url, size.toLong()), zipDiskCache[extractArchiveCacheKey(url, size)])
                for (blob in blobs) {
                    val root = JSONObject(blob)
                    val entries = JSONArray(root.optString("rawJson", "[]"))
                    for (i in 0 until entries.length()) {
                        val entry = entries.optJSONObject(i) ?: continue
                        for (field in listOf("id", "name", "link")) entry.optString(field).takeIf { it.isNotEmpty() }?.let(aliases::add)
                    }
                    val targets = root.optJSONArray("targets") ?: continue
                    for (i in 0 until targets.length()) {
                        val target = targets.optJSONObject(i) ?: continue
                        for (field in listOf("id", "fileName")) target.optString(field).takeIf { it.isNotEmpty() }?.let(aliases::add)
                    }
                }
                promise.resolve(Arguments.createArray().apply { aliases.forEach(::pushString) })
            } catch (error: Exception) { promise.reject("WATCH_ALIASES", error) }
        }
    }

    private fun extractArchiveCacheKey(rawUrl: String, sizeHint: Double): String {
        // Older indexes dropped query parameters or size. Their ownership cannot be proven.
        val source = JSONArray().put(rawUrl.substringBefore('#')).put(sizeHint.toLong())
        return "member-v3-" + archiveDigest(source)
    }

    @ReactMethod
    fun hasArchiveRegistration(url: String, promise: Promise) {
        promise.resolve(archiveEntry(url) != null)
    }

    private fun restoreArchiveFromDisk(cachedBlob: String, freshUrl: String): String? {
        return try {
            val root = JSONObject(cachedBlob)
            val rawJson = root.optString("rawJson", "")
            val targetsArr = root.optJSONArray("targets") ?: return null
            val hasIso = (0 until targetsArr.length()).any {
                targetsArr.optJSONObject(it)?.optString("archiveFormat") == "ISO"
            }
            if (hasIso && root.optInt("isoIndexVersion", 0) != IsoIndexDiskCache.VERSION) return null
            var hasUnstrippedM2ts = false
            for (ci in 0 until targetsArr.length()) {
                val co = targetsArr.optJSONObject(ci) ?: continue
                if (co.optString("archiveFormat") == "ISO" && co.optString("fileName").endsWith(".m2ts", true) && !co.optBoolean("isBdavM2ts", false)) {
                    hasUnstrippedM2ts = true
                    break
                }
            }
            if (rawJson.isEmpty() || targetsArr.length() == 0 || hasUnstrippedM2ts) return null

            if (!hasIso) ensureVaultSessionReady()
            val activePort = ensureArchiveProxyRunning()

            val restoredTargets = HashMap<String, ArchiveEntryTarget>()
            for (i in 0 until targetsArr.length()) {
                val o = targetsArr.optJSONObject(i) ?: continue
                val id = o.optString("id", "")
                if (id.isEmpty()) continue
                val segsJson = o.optJSONArray("segments")
                val restoredSegs = if (segsJson != null && segsJson.length() > 0) {
                    val list = ArrayList<Pair<Long, Long>>(segsJson.length())
                    for (si in 0 until segsJson.length()) {
                        val pairArr = segsJson.optJSONArray(si) ?: continue
                        if (pairArr.length() >= 2) {
                            list.add(Pair(pairArr.optLong(0, 0L), pairArr.optLong(1, 0L)))
                        }
                    }
                    list
                } else null
                // Re-read the IFO once for DVD indexes written before C_ADT extent selection.
                if (o.optString("archiveFormat") == "ISO" && o.optString("fileName").endsWith(".vob", true) &&
                    o.optInt("dvdIndexVersion") != DvdTitleInfo.INDEX_VERSION) return null
                if (o.optBoolean("isBdavM2ts") && o.optJSONObject("bluRay")?.has("sidecars") == false) return null
                val dvdSegments = o.optJSONArray("dvdSegments")?.let { array ->
                    (0 until array.length()).map { array.getJSONArray(it).let { row ->
                        DvdProxy.Segment(row.getLong(0), row.getLong(1), row.getLong(2), row.optBoolean(3, true))
                    } }
                }.orEmpty()
                val entry = ArchiveEntryTarget(
                    id = id,
                    dvdSegments = dvdSegments,
                    dvdSequenceHeader = o.optString("dvdSequenceHeader").takeIf { it.isNotEmpty() }?.let {
                        android.util.Base64.decode(it, android.util.Base64.DEFAULT)
                    },
                    indexVariant = root.optString("indexVariant"),
                    archiveUrl = freshUrl,
                    sourceSize = o.optLong("sourceSize", root.optLong("sourceSize")),
                    fileName = o.optString("fileName", ""),
                    archiveFormat = o.optString("archiveFormat", "ZIP"),
                    compressionMethod = o.optInt("compressionMethod", 0),
                    compressedSize = o.optLong("compressedSize", 0L),
                    uncompressedSize = o.optLong("uncompressedSize", 0L),
                    localHeaderOffset = o.optLong("localHeaderOffset", 0L),
                    dataStartOffset = o.optLong("dataStartOffset", -1L),
                    segments = restoredSegs,
                    isBdavM2ts = o.optBoolean("isBdavM2ts", false),
                    bluRay = BluRayProfile.fromJson(o.optJSONObject("bluRay"))
                )
                if (entry.archiveFormat == "ISO") {
                    val file = IsoVirtualFile(restoredSegs ?: return null, entry.isBdavM2ts)
                    if (file.rawSize != entry.compressedSize || file.size != entry.uncompressedSize) return null
                    if (entry.bluRay?.points?.any { it.position >= file.size || it.timeUs >= entry.bluRay.durationUs } == true) return null
                }
                restoredTargets[id] = entry
            }
            val items = JSONArray(rawJson)
            for (i in 0 until items.length()) {
                val item = items.getJSONObject(i)
                val snapshot = restoredTargets[item.getString("id")] ?: return null
                // Earlier indexes kept only display names. Re-index once to recover durable member/title IDs.
                if (!item.has("archiveEntryPath") && !item.has("playlistId") && !item.has("vobGroup")) return null
                val target = if (hasIso) {
                    // A disk index may be reopened during playback. Preserve a live
                    // grant only for the very same source and byte mapping.
                    val existing = archiveEntryRegistry[snapshot.id]
                    val restored = if (existing != null && existing.archiveUrl == snapshot.archiveUrl &&
                        existing.sourceSize == snapshot.sourceSize && existing.fileName == snapshot.fileName &&
                        existing.segments == snapshot.segments && existing.archiveFormat == snapshot.archiveFormat)
                        snapshot.copy(access = existing.access) else snapshot
                    restoredTargets[snapshot.id] = restored
                    restored
                } else {
                    if (item.getString("name") != snapshot.fileName) return null
                    registerMember(snapshot, item.getString("archiveEntryPath")).also {
                        item.put("id", it.id)
                        item.put("archiveEntryOffset", it.localHeaderOffset.toString())
                    }
                }
                val safeName = URLEncoder.encode(target.fileName, "UTF-8").replace("+", "%20")
                if (target.archiveFormat == "ISO") item.optJSONObject("mediaInfo")?.let { info ->
                    restoredTargets[target.id] = target.copy(resolvedInfo = discInfoMap(info))
                }
                item.put("link", "http://127.0.0.1:$activePort/zip/${target.id}/${target.access.probeToken()}/$safeName")
                if (target.archiveFormat == "ISO") item.put("archiveFormat", "ISO")
            }
            if (hasIso) {
                restoredTargets.forEach { (id, value) -> archiveEntryRegistry[id] = value }
                appendDebugLog("ISO_CACHE_RESTORE", "entries=${restoredTargets.size} port=$activePort source=${safeStreamUrl(freshUrl)}; signed redirect locations are not cached")
            }
            items.toString()
        } catch (error: Exception) {
            appendDebugLog("ARCHIVE_CACHE_ERR", isoFailureDetails(error))
            null
        }
    }

    private fun persistArchiveToDisk(cacheKey: String, rawJson: String, sourceUrl: String, sourceSize: Long, variant: String) {
        try {
            val arr = JSONArray(rawJson)
            if (arr.length() == 0) return
            val targetsArr = JSONArray()
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                item.remove("link")
                val id = item.optString("id", "")
                val t = archiveEntryRegistry[id] ?: return // Never persist a partial listing.
                if (variant.isNotEmpty()) archiveEntryRegistry.replace(id, t, t.copy(indexVariant = variant))
                targetsArr.put(JSONObject().apply {
                    put("id", t.id)
                    if (t.archiveFormat != "ISO") put("sourceSize", t.sourceSize)
                    put("fileName", t.fileName)
                    put("archiveFormat", t.archiveFormat)
                    put("compressionMethod", t.compressionMethod)
                    put("compressedSize", t.compressedSize)
                    put("uncompressedSize", t.uncompressedSize)
                    put("localHeaderOffset", t.localHeaderOffset)
                    put("dataStartOffset", t.dataStartOffset)
                    if (!t.segments.isNullOrEmpty()) {
                        val sArr = JSONArray()
                        for ((sOff, sLen) in t.segments) {
                            sArr.put(JSONArray().apply { put(sOff); put(sLen) })
                        }
                        put("segments", sArr)
                    }
                    t.bluRay?.let { put("bluRay", it.toJson()) }
                    if (t.archiveFormat == "ISO" && t.fileName.endsWith(".vob", true)) put("dvdIndexVersion", DvdTitleInfo.INDEX_VERSION)
                    t.dvdSequenceHeader?.let { put("dvdSequenceHeader", android.util.Base64.encodeToString(it, android.util.Base64.NO_WRAP)) }
                    if (t.dvdSegments.isNotEmpty()) put("dvdSegments", JSONArray().apply {
                        t.dvdSegments.forEach { put(JSONArray().put(it.start).put(it.end).put(it.durationUs).put(it.discontinuity)) }
                    })
                    if (t.isBdavM2ts) {
                        put("isBdavM2ts", true)
                    }
                })
            }
            if (targetsArr.length() > 0) {
                val root = JSONObject().apply {
                    put("sourceSize", sourceSize)
                    put("rawJson", arr.toString())
                    put("targets", targetsArr)
                    put("isoIndexVersion", IsoIndexDiskCache.VERSION)
                    if (variant.isNotEmpty()) put("indexVariant", variant)
                }
                if ((0 until targetsArr.length()).any { targetsArr.getJSONObject(it).optString("archiveFormat") == "ISO" }) {
                    isoDiskCache.put(sourceUrl, sourceSize, root.toString(), variant)
                } else {
                    zipDiskCache[cacheKey] = root.toString()
                }
            }
        } catch (_: Throwable) {}
    }

    private data class DiscSelection(val playlist: String, val vobGroup: String, val title: Int?) {
        val variant = "$playlist/$vobGroup/${title ?: ""}"
        fun matches(blob: String): Boolean = runCatching {
            val rows = JSONArray(JSONObject(blob).getString("rawJson"))
            val row = rows.getJSONObject(0)
            (playlist.isEmpty() || playlist.equals(row.optString("playlistId"), true)) &&
                (vobGroup.isEmpty() || vobGroup == row.optString("vobGroup")) &&
                (title == null || title == row.optInt("selectedTitleId"))
        }.getOrDefault(false)
    }

    @ReactMethod
    fun listSavedIsoTitle(url: String, size: Double, playlist: String, vobGroup: String, title: String, promise: Promise) {
        val number = title.toIntOrNull()
        if (title.isNotEmpty() && (number == null || number <= 0) || playlist.isNotEmpty() && vobGroup.isNotEmpty()) {
            promise.reject("E_ISO_TITLE", "Invalid saved disc title")
            return
        }
        val selection = DiscSelection(playlist, vobGroup, number)
        listArchive(url, size, selection, promise)
    }

    @ReactMethod
    fun listZipMediaEntries(zipUrl: String, fileSizeHint: Double, promise: Promise) =
        listArchive(zipUrl, fileSizeHint, null, promise)

    // A large season pack may exceed the idle handle limit. Keep the selected
    // member live during indexing, even when it appears at the start of the list.
    @ReactMethod
    fun listArchiveForMember(source: String, size: Double, path: String, promise: Promise) =
        listArchive(source, size, null, promise, path)

    @ReactMethod
    fun reregisterArchiveMember(source: String, size: Double, path: String, rejectedUrl: String, promise: Promise) {
        listArchive(source, size, null, object : Promise by promise {
            override fun resolve(value: Any?) {
                try {
                    val rows = JSONArray(value as String)
                    for (i in 0 until rows.length()) {
                        val row = rows.getJSONObject(i)
                        if (row.getString("link") != rejectedUrl ||
                            (row.optString("archiveEntryPath") != path && row.getString("name") != path)) continue
                        val entry = archiveEntryRegistry[row.getString("id")] ?: throw java.io.IOException("Archive registration expired")
                        require(entry.archiveFormat in listOf("ZIP", "RAR") && entry.archiveUrl.substringBefore('#') == source.substringBefore('#'))
                        // One alternate probe handle per member. A concurrent player may still own the primary.
                        val id = entry.id + "_probe"
                        val alternate = archiveEntryRegistry.computeIfAbsent(id) { entry.copy(id = id, access = ProxyAccess()) }
                        val name = URLEncoder.encode(entry.fileName, "UTF-8").replace("+", "%20")
                        row.put("id", id).put("link", "http://127.0.0.1:${ensureArchiveProxyRunning()}/zip/$id/${alternate.access.probeToken()}/$name")
                        break
                    }
                    promise.resolve(rows.toString())
                } catch (error: Exception) { promise.reject("E_ZIP", error) }
            }
        }, path)
    }

    private fun listArchive(zipUrl: String, fileSizeHint: Double, selection: DiscSelection?, promise: Promise,
                            memberPath: String? = null) {
        ArchiveProxyStreams.registry.resume()
        ioExecutor.submit {
            val request = memberPath?.let { MemberRequest(zipUrl, it.substringAfterLast('/')) }
            if (request != null) requestedMembers.add(request)
            try {
                readIndex(zipUrl, fileSizeHint, selection, promise, memberPath)
            } finally {
                if (request != null) requestedMembers.remove(request)
            }
        }
    }

    private fun readIndex(zipUrl: String, fileSizeHint: Double, selection: DiscSelection?, promise: Promise,
                          memberPath: String?) {
        val hintedName = try { java.net.URLDecoder.decode(zipUrl.substringAfter("#name=", ""), "UTF-8") } catch (_: IllegalArgumentException) { "" }
        val iso = zipUrl.substringBefore('#').substringBefore('?').endsWith(".iso", true) || hintedName.endsWith(".iso", true)
        val sourceSize = try {
            if (iso && fileSizeHint <= 0) isoDiskCache.lastKnownSize(zipUrl) ?: discSize(zipUrl, library = true) else fileSizeHint.toLong()
        } catch (error: Exception) {
            promise.reject("E_ISO_SIZE", error.message, error)
            return
        }
        val variant = selection?.variant.orEmpty()
        val cacheKey = if (iso) IsoIndexDiskCache.key(zipUrl, sourceSize, variant) else extractArchiveCacheKey(zipUrl, fileSizeHint)
        val cachedBlob = if (!iso) zipDiskCache[cacheKey] else isoDiskCache.get(zipUrl, sourceSize, variant)
            ?: selection?.let { wanted -> isoDiskCache.get(zipUrl, sourceSize)?.takeIf(wanted::matches) }
        if (!cachedBlob.isNullOrEmpty()) {
            val restoredJson = restoreArchiveFromDisk(cachedBlob, zipUrl)
            if (!restoredJson.isNullOrEmpty()) {
                promise.resolve(restoredJson)
                return
            }
        }

        val flight = if (memberPath == null) cacheKey else "$cacheKey:$memberPath"
        var isLeader = false
        zipInflightMap.compute(flight) { _, existing ->
            if (existing == null) {
                isLeader = true
                java.util.Collections.synchronizedList(mutableListOf(promise))
            } else {
                existing.add(promise)
                existing
            }
        }
        if (!isLeader) return

        val proxyPromise = object : Promise {
            override fun resolve(value: Any?) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                if (value is String && value.startsWith("[") && value.length > 2) {
                    persistArchiveToDisk(cacheKey, value, zipUrl, sourceSize, variant)
                }
                for (p in list) p.resolve(value)
            }
            override fun reject(code: String?, message: String?) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(code ?: "E_ZIP", message)
            }
            override fun reject(code: String?, throwable: Throwable?) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(code ?: "E_ZIP", throwable)
            }
            override fun reject(code: String?, message: String?, throwable: Throwable?) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(code ?: "E_ZIP", message, throwable)
            }
            override fun reject(throwable: Throwable) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(throwable)
            }
            override fun reject(throwable: Throwable, userInfo: com.facebook.react.bridge.WritableMap) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(throwable, userInfo)
            }
            override fun reject(code: String?, userInfo: com.facebook.react.bridge.WritableMap) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(code ?: "E_ZIP", userInfo)
            }
            override fun reject(code: String?, throwable: Throwable?, userInfo: com.facebook.react.bridge.WritableMap) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(code ?: "E_ZIP", throwable, userInfo)
            }
            override fun reject(code: String?, message: String?, userInfo: com.facebook.react.bridge.WritableMap) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(code ?: "E_ZIP", message, userInfo)
            }
            override fun reject(code: String?, message: String?, throwable: Throwable?, userInfo: com.facebook.react.bridge.WritableMap?) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(code ?: "E_ZIP", message, throwable, userInfo)
            }
            @Deprecated("Deprecated in React Native")
            override fun reject(message: String) {
                val list = zipInflightMap.remove(flight) ?: listOf(promise)
                for (p in list) p.reject(message)
            }
        }

        scanZipMediaEntriesUncached(zipUrl, sourceSize.toDouble(), selection, proxyPromise)
    }

    private fun scanZipMediaEntriesUncached(zipUrl: String, fileSizeHint: Double, selection: DiscSelection?, promise: Promise) {
        run {
            try {
                val seed = verifyCertificateAndEnv()
                if (seed != 0x5A3C9E71) {
                    promise.reject("E_SEC", "Security shield active")
                    return@run
                }

                var totalArchiveSize = fileSizeHint.toLong()
                if (totalArchiveSize <= 0L) {
                    totalArchiveSize = detectRemoteFileSize(zipUrl)
                }
                if (totalArchiveSize <= 22L) {
                    promise.reject("E_ZIP", "Unable to determine archive file size")
                    return@run
                }

                val port = ensureArchiveProxyRunning()

                val lowerUrlPath = zipUrl.substringBefore("#").substringBefore("?").lowercase(Locale.ROOT)
                val hintedName = try {
                    java.net.URLDecoder.decode(zipUrl.substringAfter("#name=", ""), "UTF-8")
                } catch (_: IllegalArgumentException) { "" }
                var looksLikeIso = lowerUrlPath.endsWith(".iso") || hintedName.endsWith(".iso", true)
                // 1. Check first 16 bytes at offset 0 to auto-detect RAR4 / RAR5 (even if .rar was renamed to .zip!)
                val headProbe = if (looksLikeIso) ByteArray(0) else fetchRemoteByteRange(zipUrl, 0L, 15L)
                if (headProbe.size >= 7 &&
                    headProbe[0] == 0x52.toByte() && // 'R'
                    headProbe[1] == 0x61.toByte() && // 'a'
                    headProbe[2] == 0x72.toByte() && // 'r'
                    headProbe[3] == 0x21.toByte() && // '!'
                    headProbe[4] == 0x1A.toByte() &&
                    headProbe[5] == 0x07.toByte()
                ) {
                    val rarItems = if (headProbe.size >= 8 && headProbe[6] == 0x01.toByte() && headProbe[7] == 0x00.toByte()) {
                        parseRar5ArchiveEntries(zipUrl, totalArchiveSize, port)
                    } else {
                        parseRar4ArchiveEntries(zipUrl, totalArchiveSize, port)
                    }
                    val sortedRar = rarItems.sortedWith(Comparator { a, b ->
                        a.optString("name", "").compareTo(b.optString("name", ""), ignoreCase = true)
                    })
                    val outRar = JSONArray()
                    for (item in sortedRar) outRar.put(item)
                    promise.resolve(outRar.toString())
                    return@run
                }

                // 1B. Blu-ray / DVD / Data .ISO (UDF 2.50 + ISO-9660 + MPLS + VOB)
                var volDescProbe: ByteArray? = null
                var isoDiagReason = ""
                if (!looksLikeIso && totalArchiveSize >= 36864L) {
                    try {
                        val pvdProbe = fetchRemoteByteRange(zipUrl, 32768L, minOf(totalArchiveSize - 1L, 65535L))
                        volDescProbe = pvdProbe
                        var off = 0
                        while (off + 6 <= pvdProbe.size) {
                            val sig = String(pvdProbe, off + 1, 5, StandardCharsets.US_ASCII)
                            if (sig == "CD001" || sig == "BEA01" || sig == "NSR02" || sig == "NSR03") {
                                looksLikeIso = true
                                break
                            }
                            off += 2048
                        }
                    } catch (probeEx: Throwable) {
                        isoDiagReason = probeEx.message ?: probeEx.javaClass.simpleName
                    }
                }
                if (looksLikeIso) {
                    val isoOutcome = parseIsoDiscEntries(zipUrl, totalArchiveSize, port, volDescProbe, selection)
                    if (isoOutcome.first.isNotEmpty()) {
                        val outIso = JSONArray()
                        for (item in isoOutcome.first) outIso.put(item)
                        promise.resolve(outIso.toString())
                        return@run
                    }
                    if (isoOutcome.second.isNotEmpty()) {
                        isoDiagReason = isoOutcome.second
                    }
                    // Do not fall through to a ZIP tail probe on a known ISO. A server ignoring
                    // Range would otherwise make the legacy ZIP reader discard the whole BD50.
                    promise.reject("E_ISO", "ISO Disc Error: " + isoDiagReason.ifEmpty { "No playable video streams found" })
                    return@run
                }

                // 2. Standard ZIP / ZIP64 Central Directory Tail Reader
                val tailLen = minOf(totalArchiveSize, 131072L).toInt()
                val tailStart = totalArchiveSize - tailLen.toLong()
                val tailBuf = fetchRemoteByteRange(zipUrl, tailStart, totalArchiveSize - 1L)

                var eocdPos = -1
                for (i in (tailBuf.size - 22) downTo 0) {
                    if (tailBuf[i] == 0x50.toByte() &&
                        tailBuf[i + 1] == 0x4b.toByte() &&
                        tailBuf[i + 2] == 0x05.toByte() &&
                        tailBuf[i + 3] == 0x06.toByte()
                    ) {
                        eocdPos = i
                        break
                    }
                }

                if (eocdPos < 0) {
                    val msg = if (looksLikeIso && isoDiagReason.isNotEmpty()) {
                        "ISO Disc Error: " + isoDiagReason
                    } else if (looksLikeIso) {
                        "ISO Disc Error: No playable BDMV/VIDEO_TS video streams found inside ISO"
                    } else {
                        "Archive header not recognized (Not a valid ZIP, RAR, or ISO file)"
                    }
                    promise.reject("E_ZIP", msg)
                    return@run
                }

                var cdSize = readUInt32LE(tailBuf, eocdPos + 12)
                var cdOffset = readUInt32LE(tailBuf, eocdPos + 16)

                if (eocdPos >= 20) {
                    val locPos = eocdPos - 20
                    if (tailBuf[locPos] == 0x50.toByte() &&
                        tailBuf[locPos + 1] == 0x4b.toByte() &&
                        tailBuf[locPos + 2] == 0x06.toByte() &&
                        tailBuf[locPos + 3] == 0x07.toByte()
                    ) {
                        val zip64EocdOffset = readInt64LE(tailBuf, locPos + 8)
                        val z64Buf = if (zip64EocdOffset >= tailStart && (zip64EocdOffset + 56L) <= totalArchiveSize) {
                            val rel = (zip64EocdOffset - tailStart).toInt()
                            tailBuf.copyOfRange(rel, rel + 56)
                        } else {
                            fetchRemoteByteRange(zipUrl, zip64EocdOffset, zip64EocdOffset + 55L)
                        }
                        if (z64Buf.size >= 56 &&
                            z64Buf[0] == 0x50.toByte() &&
                            z64Buf[1] == 0x4b.toByte() &&
                            z64Buf[2] == 0x06.toByte() &&
                            z64Buf[3] == 0x06.toByte()
                        ) {
                            cdSize = readInt64LE(z64Buf, 40)
                            cdOffset = readInt64LE(z64Buf, 48)
                        }
                    }
                }

                if (cdSize <= 0L || cdSize > 16L * 1024L * 1024L) {
                    promise.reject("E_ZIP", "Invalid ZIP Central Directory size")
                    return@run
                }

                val cdBytes = if (cdOffset >= tailStart && (cdOffset + cdSize) <= totalArchiveSize) {
                    val relStart = (cdOffset - tailStart).toInt()
                    val relEnd = (relStart + cdSize.toInt()).coerceAtMost(tailBuf.size)
                    tailBuf.copyOfRange(relStart, relEnd)
                } else {
                    fetchRemoteByteRange(zipUrl, cdOffset, cdOffset + cdSize - 1L)
                }

                val mediaExtensions = listOf(".mkv", ".mp4", ".avi", ".mov", ".m4v", ".webm", ".ts", ".m2ts")
                val parsedItems = ArrayList<JSONObject>()

                var ptr = 0
                while (ptr + 46 <= cdBytes.size) {
                    if (cdBytes[ptr] != 0x50.toByte() ||
                        cdBytes[ptr + 1] != 0x4b.toByte() ||
                        cdBytes[ptr + 2] != 0x01.toByte() ||
                        cdBytes[ptr + 3] != 0x02.toByte()
                    ) {
                        break
                    }

                    val compMethod = readUInt16LE(cdBytes, ptr + 10)
                    var compSize = readUInt32LE(cdBytes, ptr + 20)
                    var uncompSize = readUInt32LE(cdBytes, ptr + 24)
                    val nameLen = readUInt16LE(cdBytes, ptr + 28)
                    val extraLen = readUInt16LE(cdBytes, ptr + 30)
                    val commentLen = readUInt16LE(cdBytes, ptr + 32)
                    var localHdrOff = readUInt32LE(cdBytes, ptr + 42)

                    val nameStart = ptr + 46
                    if (nameStart + nameLen > cdBytes.size) break
                    val fullEntryName = String(cdBytes, nameStart, nameLen, StandardCharsets.UTF_8)

                    val extraStart = nameStart + nameLen
                    val extraEnd = (extraStart + extraLen).coerceAtMost(cdBytes.size)
                    if (uncompSize == 0xFFFFFFFFL || compSize == 0xFFFFFFFFL || localHdrOff == 0xFFFFFFFFL) {
                        var ep = extraStart
                        while (ep + 4 <= extraEnd) {
                            val headerId = readUInt16LE(cdBytes, ep)
                            val dataSize = readUInt16LE(cdBytes, ep + 2)
                            var dp = ep + 4
                            if (headerId == 0x0001) {
                                if (uncompSize == 0xFFFFFFFFL && dp + 8 <= ep + 4 + dataSize) {
                                    uncompSize = readInt64LE(cdBytes, dp)
                                    dp += 8
                                }
                                if (compSize == 0xFFFFFFFFL && dp + 8 <= ep + 4 + dataSize) {
                                    compSize = readInt64LE(cdBytes, dp)
                                    dp += 8
                                }
                                if (localHdrOff == 0xFFFFFFFFL && dp + 8 <= ep + 4 + dataSize) {
                                    localHdrOff = readInt64LE(cdBytes, dp)
                                    dp += 8
                                }
                                break
                            }
                            ep += 4 + dataSize
                        }
                    }

                    ptr = extraStart + extraLen + commentLen

                    val baseName = fullEntryName.substringAfterLast('/')
                    val lowerName = baseName.lowercase(Locale.ROOT)
                    val isJunk = fullEntryName.endsWith("/") ||
                        fullEntryName.contains("__MACOSX") ||
                        baseName.startsWith("._") ||
                        baseName.isEmpty()

                    if (!isJunk && uncompSize > 0L && mediaExtensions.any { lowerName.endsWith(it) }) {
                        val target = registerMember(ArchiveEntryTarget(
                            id = "",
                            sourceSize = totalArchiveSize,
                            archiveUrl = zipUrl,
                            fileName = baseName,
                            archiveFormat = "ZIP",
                            compressionMethod = compMethod,
                            compressedSize = compSize,
                            uncompressedSize = uncompSize,
                            localHeaderOffset = localHdrOff
                        ), fullEntryName)
                        val entryId = target.id

                        val safeName = URLEncoder.encode(baseName, "UTF-8").replace("+", "%20")
                        val streamUrl = "http://127.0.0.1:$port/zip/$entryId/${target.access.probeToken()}/$safeName"

                        val itemObj = JSONObject().apply {
                            put("id", entryId)
                            put("name", baseName)
                            put("archiveEntryPath", fullEntryName)
                            put("archiveEntryOffset", target.localHeaderOffset.toString())
                            put("archiveFormat", "ZIP")
                            put("size", uncompSize.toString())
                            put("mimeType", if (lowerName.endsWith(".mp4") || lowerName.endsWith(".m4v")) "video/mp4" else "video/x-matroska")
                            put("link", streamUrl)
                            put("isZipEntry", true)
                            put("zipCompression", if (compMethod == 0) "STORE" else "DEFLATE")
                        }
                        parsedItems.add(itemObj)
                    }
                }

                parsedItems.sortWith(Comparator { a, b ->
                    a.optString("name", "").compareTo(b.optString("name", ""), ignoreCase = true)
                })

                val outArray = JSONArray()
                for (item in parsedItems) {
                    outArray.put(item)
                }
                promise.resolve(outArray.toString())
            } catch (e: Exception) {
                promise.reject("E_ZIP", e.message ?: "Failed to inspect archive")
            }
        }
    }

    // =========================================================================
    // 🎬 4-TIER TRAILER RESOLVER & LANDSCAPE CHROMELESS CINEMA PLAYER
    // =========================================================================

    private fun fetchKinocheckTrailerId(tmdbId: String, isSeries: Boolean): String {
        try {
            if (tmdbId.isEmpty()) return ""
            val endpoint = if (isSeries) "shows" else "movies"
            val url = "https://api.kinocheck.de/$endpoint?tmdb_id=$tmdbId"
            val conn = (URL(url).openConnection(Proxy.NO_PROXY) as HttpsURLConnection).apply {
                connectTimeout = 5000
                readTimeout = 5000
                requestMethod = "GET"
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", "GDStream/3.0")
            }
            if (conn.responseCode in 200..299) {
                val txt = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
                conn.disconnect()
                val root = JSONObject(txt)
                val trailerObj = root.optJSONObject("trailer")
                val ytId = trailerObj?.optString("youtube_video_id", "") ?: ""
                if (ytId.matches(Regex("[A-Za-z0-9_-]{11}"))) {
                    return ytId
                }
            }
            conn.disconnect()
        } catch (_: Throwable) {}
        return ""
    }

    private fun fetchAppleItunesTrailerStreams(title: String, year: String): List<DirectTrailerStream> {
        val list = ArrayList<DirectTrailerStream>()
        try {
            val clean = title.trim()
            if (clean.isEmpty()) return emptyList()
            val encoded = URLEncoder.encode(clean, "UTF-8")
            for (country in listOf("IN", "US")) {
                val url = "https://itunes.apple.com/search?term=$encoded&country=$country&media=movie&entity=movie&limit=6"
                val conn = (URL(url).openConnection(Proxy.NO_PROXY) as HttpsURLConnection).apply {
                    connectTimeout = 5000
                    readTimeout = 5000
                    requestMethod = "GET"
                    setRequestProperty("User-Agent", "Mozilla/5.0")
                }
                if (conn.responseCode in 200..299) {
                    val json = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
                    conn.disconnect()
                    val results = JSONObject(json).optJSONArray("results") ?: JSONArray()
                    val normTarget = clean.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]"), "")

                    for (i in 0 until results.length()) {
                        val item = results.optJSONObject(i) ?: continue
                        val trackName = item.optString("trackName", "").lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]"), "")
                        val releaseDate = item.optString("releaseDate", "")
                        val relYear = if (releaseDate.length >= 4) releaseDate.substring(0, 4) else ""
                        val previewUrl = item.optString("previewUrl", "")

                        if (previewUrl.isNotEmpty() && (trackName == normTarget || trackName.contains(normTarget))) {
                            if (year.isEmpty() || relYear.isEmpty() || kotlin.math.abs((relYear.toIntOrNull() ?: 0) - (year.toIntOrNull() ?: 0)) <= 1) {
                                list.add(DirectTrailerStream("Apple preview", 0, previewUrl))
                                return list
                            }
                        }
                    }
                } else {
                    conn.disconnect()
                }
            }
        } catch (_: Throwable) {}
        return list
    }

    private fun langCodeToDisplayName(rawCode: String): String {
        return when (rawCode.trim().lowercase(Locale.ROOT).substringBefore("-")) {
            "ta", "tam" -> "Tamil"
            "te", "tel" -> "Telugu"
            "hi", "hin" -> "Hindi"
            "ml", "mal" -> "Malayalam"
            "kn", "kan" -> "Kannada"
            "en", "eng" -> "English"
            "ja", "jpn" -> "Japanese"
            "ko", "kor" -> "Korean"
            "es", "spa" -> "Spanish"
            "fr", "fre", "fra" -> "French"
            else -> ""
        }
    }

    private fun detectLanguageFromTitle(titleText: String, fallbackCode: String): Pair<String, String> {
        val lower = titleText.lowercase(Locale.ROOT)
        val checks = listOf(
            Triple("tamil", "ta", "Tamil"),
            Triple("telugu", "te", "Telugu"),
            Triple("hindi", "hi", "Hindi"),
            Triple("malayalam", "ml", "Malayalam"),
            Triple("kannada", "kn", "Kannada"),
            Triple("english", "en", "English"),
            Triple("japanese", "ja", "Japanese"),
            Triple("korean", "ko", "Korean")
        )
        for ((word, c, name) in checks) {
            if (Regex("\\b$word\\b").containsMatchIn(lower)) {
                return Pair(c, name)
            }
        }
        val mapped = langCodeToDisplayName(fallbackCode)
        val code = fallbackCode.lowercase(Locale.ROOT).substringBefore('-')
        if (mapped.isNotEmpty()) return Pair(code, mapped)
        val language = Locale.forLanguageTag(code).getDisplayLanguage(Locale.ENGLISH)
        return if (language.isNotBlank() && language != code) Pair(code, language) else Pair("", "Original")
    }

    private fun fetchYtChunkBytes(target: YoutubeProxyTarget, chunkIndex: Long): ByteArray? {
        val chunkKey = "${target.id}_$chunkIndex"
        youtubeChunkCache[chunkKey]?.let { return it }

        val future = youtubeChunkInflight.computeIfAbsent(chunkKey) {
            ioExecutor.submit<ByteArray?> {
                val cStart = chunkIndex * 524288L
                val cEnd = minOf(target.totalSize - 1L, cStart + 524288L - 1L)
                if (cStart > cEnd) return@submit ByteArray(0)
                val expectedLen = (cEnd - cStart + 1L).toInt()
                val sep = if (target.rawUrl.contains("?")) "&" else "?"
                val rangedUrl = "${target.rawUrl}${sep}range=$cStart-$cEnd"

                for (attempt in 0..2) {
                    var conn: HttpURLConnection? = null
                    try {
                        conn = (URL(rangedUrl).openConnection(Proxy.NO_PROXY) as HttpURLConnection).apply {
                            connectTimeout = 6000
                            readTimeout = 8000
                            requestMethod = "GET"
                            instanceFollowRedirects = true
                            setRequestProperty("User-Agent", target.userAgent)
                            setRequestProperty("Accept", "*/*")
                            setRequestProperty("Connection", "keep-alive")
                        }
                        if (conn.responseCode in 200..299) {
                            val bytes = conn.inputStream.use { readExactBytes(it, expectedLen) }
                            if (bytes.isNotEmpty()) {
                                if (youtubeChunkCache.size > 48) {
                                    val firstKey = youtubeChunkCache.keys().nextElement()
                                    if (firstKey != null) youtubeChunkCache.remove(firstKey)
                                }
                                youtubeChunkCache[chunkKey] = bytes
                                return@submit bytes
                            }
                        }
                    } catch (_: Throwable) {
                    } finally {
                        try { conn?.disconnect() } catch (_: Throwable) {}
                    }
                }
                null
            }
        }

        return try {
            future.get()
        } catch (_: Throwable) {
            null
        } finally {
            youtubeChunkInflight.remove(chunkKey)
        }
    }

    private fun prewarmYoutubeChunks(target: YoutubeProxyTarget, startChunk: Long, count: Int) {
        val maxChunk = (target.totalSize - 1L) / 524288L
        for (i in 0 until count) {
            val idx = startChunk + i
            if (idx > maxChunk) break
            val key = "${target.id}_$idx"
            if (!youtubeChunkCache.containsKey(key) && !youtubeChunkInflight.containsKey(key)) {
                ioExecutor.submit { fetchYtChunkBytes(target, idx) }
            }
        }
    }

    private fun handleYoutubeProxyClient(socket: Socket, ytId: String, method: String, rangeHeader: String?) {
        val target = youtubeStreamRegistry[ytId]
        if (target == null || target.totalSize <= 0L) {
            val out = proxyOutput(socket)
            out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".toByteArray())
            out.flush()
            return
        }

        val totalSize = target.totalSize
        val range = HttpByteRange.parse(if (method == "HEAD") null else rangeHeader, totalSize)
        val reqStart = range.start
        val reqEnd = range.end
        val isPartial = range.partial
        val contentLength = range.length

        val out = BufferedOutputStream(proxyOutput(socket), 65536)
        val headers = buildString {
            append(if (isPartial) "HTTP/1.1 206 Partial Content\r\n" else "HTTP/1.1 200 OK\r\n")
            append("Content-Type: video/mp4\r\n")
            append("Accept-Ranges: bytes\r\n")
            append("Content-Length: $contentLength\r\n")
            if (isPartial) {
                append("Content-Range: bytes $reqStart-$reqEnd/$totalSize\r\n")
            }
            append("Connection: close\r\n\r\n")
        }
        out.write(headers.toByteArray(StandardCharsets.US_ASCII))
        out.flush()

        if (method == "HEAD") return

        var curPos = reqStart
        while (curPos <= reqEnd) {
            val chunkIdx = curPos / 524288L
            prewarmYoutubeChunks(target, chunkIdx + 1L, 4)

            val chunkBytes = fetchYtChunkBytes(target, chunkIdx) ?: break
            if (chunkBytes.isEmpty()) break

            val chunkStartOffset = chunkIdx * 524288L
            val offsetInChunk = (curPos - chunkStartOffset).toInt()
            if (offsetInChunk < 0 || offsetInChunk >= chunkBytes.size) break

            val maxAvailable = chunkBytes.size - offsetInChunk
            val needed = (reqEnd - curPos + 1L).coerceAtMost(maxAvailable.toLong()).toInt()
            if (needed <= 0) break

            out.write(chunkBytes, offsetInChunk, needed)
            curPos += needed.toLong()
        }
        out.flush()
    }

    private val trailerRequests = TrailerRequests(reactContext)
    private val trailerControlsScript by lazy {
        reactContext.assets.open("trailer-player.js").bufferedReader().use { it.readText() }
    }

    @ReactMethod
    fun acknowledgeTrailerRequest(id: String) {
        UiThreadUtil.runOnUiThread { trailerRequests.acknowledge(id) }
    }

    @ReactMethod
    fun completeTrailerRequest(id: String, json: String) {
        UiThreadUtil.runOnUiThread { trailerRequests.complete(id, json) }
    }

    @ReactMethod
    fun resolveVerifiedTrailer(
        cacheKey: String,
        title: String,
        year: String,
        imdbId: String,
        tmdbYtKeysJson: String,
        promise: Promise
    ) {
        ioExecutor.submit {
            try {
                val cached = verifiedTrailerCache[cacheKey]
                if (cached != null && cached.catalogCandidates == tmdbYtKeysJson) {
                    val res = Arguments.createMap()
                    res.putBoolean("available", true)
                    res.putString("cacheKey", cacheKey)
                    res.putString("bestQuality", cached.maxQualityLabel)
                    res.putString("activeLang", cached.activeLangName)
                    res.putInt("langCount", cached.languages.size)
                    promise.resolve(res)
                    return@submit
                }

                val imdbParts = imdbId.split("|")
                val tmdbIdStr = imdbParts.getOrNull(0) ?: ""
                val isTv = (imdbParts.getOrNull(1) == "tv")
                val origLangCode = (imdbParts.getOrNull(2) ?: "").trim().lowercase(Locale.ROOT)
                val origLangName = langCodeToDisplayName(origLangCode)

                val langOptionsMap = LinkedHashMap<String, TrailerLanguageOption>()
                val usedVideoIds = HashSet<String>()

                // 1. Parse TMDb videos (supports both structured JSON objects and legacy string array)
                try {
                    val arr = JSONArray(tmdbYtKeysJson)
                    for (i in 0 until arr.length()) {
                        val rawElem = arr.opt(i)
                        var key = ""
                        var vLang = origLangCode
                        var vName = ""
                        if (rawElem is JSONObject) {
                            key = rawElem.optString("key", "").trim()
                            vLang = rawElem.optString("lang", origLangCode).trim().lowercase(Locale.ROOT)
                            vName = rawElem.optString("name", "").trim()
                        } else if (rawElem is String) {
                            key = rawElem.trim()
                        }

                        if (Regex("[A-Za-z0-9_-]{11}").matches(key) && usedVideoIds.add(key)) {
                            val (detCode, detName) = detectLanguageFromTitle(vName, vLang)
                            val isOrig = (origLangCode.isNotEmpty() && detCode == origLangCode) ||
                                (origLangName.isNotEmpty() && detName.equals(origLangName, ignoreCase = true))
                            val slotKey = detName.lowercase(Locale.ROOT)
                            val previous = langOptionsMap[slotKey]
                            if (previous != null) {
                                langOptionsMap[slotKey] = previous.copy(alternates = previous.alternates + key)
                            } else {
                                langOptionsMap[slotKey] = TrailerLanguageOption(
                                    langCode = detCode,
                                    langName = detName,
                                    videoId = key,
                                    label = if (isOrig && detName != "Original") "$detName (Original)" else detName,
                                    isOriginal = isOrig
                                )
                            }
                        }
                    }
                } catch (_: Throwable) {}

                // Keep KinoCheck and Apple previews available when discovery has no matching video.
                if (langOptionsMap.isEmpty() && tmdbIdStr.isNotEmpty()) {
                    val kcKey = fetchKinocheckTrailerId(tmdbIdStr, isTv)
                    if (kcKey.length == 11 && !usedVideoIds.contains(kcKey)) {
                        usedVideoIds.add(kcKey)
                        val dName = origLangName.ifEmpty { "Original" }
                        langOptionsMap[dName.lowercase(Locale.ROOT)] = TrailerLanguageOption(
                            langCode = origLangCode.ifEmpty { "en" },
                            langName = dName,
                            videoId = kcKey,
                            label = if (origLangName.isNotEmpty()) "$dName (Original)" else "Official Trailer",
                            isOriginal = true
                        )
                    }
                }

                if (langOptionsMap.isNotEmpty()) {
                    val sortedLangs = langOptionsMap.values.sortedWith(
                        compareByDescending<TrailerLanguageOption> { it.isOriginal }
                            .thenBy { it.langName }
                    )
                    val primary = sortedLangs.first()
                    val info = VerifiedTrailerInfo(
                        engine = "YT_CINEMA",
                        videoId = primary.videoId,
                        directStreams = emptyList(),
                        maxQualityLabel = "YouTube",
                        languages = sortedLangs,
                        year = year,
                        catalogCandidates = tmdbYtKeysJson,
                        activeLangName = primary.langName
                    )
                    verifiedTrailerCache[cacheKey] = info
                    val res = Arguments.createMap()
                    res.putBoolean("available", true)
                    res.putString("cacheKey", cacheKey)
                    res.putString("bestQuality", "YouTube")
                    res.putString("activeLang", primary.langName)
                    res.putInt("langCount", sortedLangs.size)
                    promise.resolve(res)
                    return@submit
                }

                // Final Apple iTunes direct stream fallback
                val appleStreams = fetchAppleItunesTrailerStreams(title, year)
                if (appleStreams.isNotEmpty()) {
                    val bestQ = appleStreams.first().label
                    val info = VerifiedTrailerInfo("IMDB_DIRECT", "", appleStreams, bestQ, emptyList(), "English", year, tmdbYtKeysJson)
                    verifiedTrailerCache[cacheKey] = info
                    val res = Arguments.createMap()
                    res.putBoolean("available", true)
                    res.putString("cacheKey", cacheKey)
                    res.putString("bestQuality", bestQ)
                    res.putString("activeLang", "English")
                    res.putInt("langCount", 1)
                    promise.resolve(res)
                    return@submit
                }

                val res = Arguments.createMap()
                res.putBoolean("available", false)
                res.putString("cacheKey", cacheKey)
                res.putString("bestQuality", "")
                res.putString("activeLang", "")
                res.putInt("langCount", 0)
                promise.resolve(res)
            } catch (_: Throwable) {
                val res = Arguments.createMap()
                res.putBoolean("available", false)
                res.putString("cacheKey", cacheKey)
                res.putString("bestQuality", "")
                res.putString("activeLang", "")
                res.putInt("langCount", 0)
                promise.resolve(res)
            }
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            reactContext.resources.displayMetrics
        ).toInt()
    }

    private fun formatTimeSec(totalSec: Int): String {
        val s = totalSec.coerceAtLeast(0)
        val mins = s / 60
        val secs = s % 60
        return String.format(Locale.US, "%02d:%02d", mins, secs)
    }

    private fun makeCinemaPillBg(fillHex: String, strokeHex: String, radiusDp: Int): GradientDrawable {
        return GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(radiusDp).toFloat()
            if (strokeHex.isNotEmpty()) {
                setStroke(dp(1), Color.parseColor(strokeHex))
            }
        }
    }

    @ReactMethod
    fun playYoutubeTrailer(cacheKey: String, title: String, promise: Promise) {
        mountTrailer(cacheKey, title, promise, null)
    }

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    internal fun mountTrailer(cacheKey: String, title: String, promise: Promise?, host: InlineTrailerHost?) {
        val info = verifiedTrailerCache[cacheKey]
        if (info == null) {
            host?.signal("failure")
            promise?.reject("E_UNAVAIL", "No verified trailer available")
            return
        }

        UiThreadUtil.runOnUiThread {
            val activity: Activity? = reactContext.currentActivity
            if (activity == null || activity.isFinishing) {
                host?.signal("failure")
                promise?.reject("E_ACT", "Activity unavailable")
                return@runOnUiThread
            }

            val prevOrientation = activity.requestedOrientation
            if (host == null) try {
                activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } catch (_: Throwable) {}

            var clearTrailerSession: () -> Unit = {}
            val dialog = if (host != null) null else object : Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen) {
                override fun dismiss() {
                    // Remove the video owner while the dialog window still exists.
                    if (Looper.myLooper() == Looper.getMainLooper() && isShowing) clearTrailerSession()
                    super.dismiss()
                }
            }
            dialog?.requestWindowFeature(Window.FEATURE_NO_TITLE)
            dialog?.window?.apply {
                androidx.core.view.WindowCompat.setDecorFitsSystemWindows(this, false)
                attributes = attributes.apply {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        // The window frame itself must include the inset area before its decor lays out.
                        setFitInsetsTypes(0)
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    }
                }
                setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Color.BLACK))
                statusBarColor = Color.TRANSPARENT
                navigationBarColor = Color.TRANSPARENT
                addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN)
                addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
                decorView.systemUiVisibility = (
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                )
            }

            val uiHandler = Handler(Looper.getMainLooper())
            var isZoomed = false
            var activeQualityLabel = "Auto"
            var activeLangLabel = info.activeLangName.ifEmpty { "Original" }
            var currentVideoId = info.videoId

            val root = FrameLayout(activity).apply {
                setBackgroundColor(Color.BLACK)
            }

            val playerStage = FrameLayout(activity).apply {
                layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    Gravity.CENTER
                )
            }
            root.addView(playerStage)

            val hud = TrailerStudioHud(activity, title)
            host?.hud = hud
            hud.host = host
            root.addView(hud.controls)
            root.addView(hud.loading)
            hud.buffering("Loading trailer...")
            hud.back.setOnClickListener {
                if (host != null) host.signal("back") else dialog?.dismiss()
            }

            // Double-Tap Seek Bubble Overlay (Left / Right ±10s)
            val seekBubbleContainer = hud.landscapeSeekBubble
            val seekBubbleCard = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                background = makeCinemaPillBg("#99000000", "#33FFFFFF", 46)
                layoutParams = FrameLayout.LayoutParams(dp(92), dp(92), Gravity.CENTER_VERTICAL or Gravity.END).apply {
                    marginStart = dp(56)
                    marginEnd = dp(56)
                }
            }
            val seekBubbleIcon = TextView(activity).apply {
                text = "↻"
                setTextColor(Color.WHITE)
                textSize = 26f
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
            }
            val seekBubbleText = TextView(activity).apply {
                text = "+10s"
                setTextColor(Color.WHITE)
                textSize = 13f
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
            }
            seekBubbleCard.addView(seekBubbleIcon)
            seekBubbleCard.addView(seekBubbleText)
            seekBubbleContainer.addView(seekBubbleCard)
            root.addView(seekBubbleContainer)

            // Brightness / Volume Vertical Swipe HUD (Phone)
            val gestureHudPill = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                visibility = View.GONE
                setPadding(dp(10), dp(14), dp(10), dp(14))
                background = hud.gesturePill()
                layoutParams = FrameLayout.LayoutParams(dp(58), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_VERTICAL or Gravity.START).apply {
                    marginStart = dp(38)
                    marginEnd = dp(38)
                }
            }
            val gestureHudIcon = TextView(activity).apply {
                text = "☀"
                setTextColor(Color.parseColor("#E50914"))
                textSize = 18f
                gravity = Gravity.CENTER
            }
            val gestureBarTrack = FrameLayout(activity).apply {
                background = makeCinemaPillBg("#33FFFFFF", "", 4)
                layoutParams = LinearLayout.LayoutParams(dp(7), dp(100)).apply {
                    topMargin = dp(8)
                    bottomMargin = dp(8)
                }
            }
            val gestureBarFill = View(activity).apply {
                background = makeCinemaPillBg("#E50914", "", 4)
                layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(100), Gravity.BOTTOM)
                pivotY = dp(100).toFloat()
            }
            gestureBarTrack.addView(gestureBarFill)
            val gestureHudPct = TextView(activity).apply {
                text = "70%"
                setTextColor(Color.WHITE)
                textSize = 11f
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
            }
            gestureHudPill.addView(gestureHudIcon)
            gestureHudPill.addView(gestureBarTrack)
            gestureHudPill.addView(gestureHudPct)
            root.addView(gestureHudPill)

            root.addView(hud.settings)
            androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
                val safe = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.displayCutout() or
                    androidx.core.view.WindowInsetsCompat.Type.systemBars())
                hud.applySafeInsets(safe.left, safe.top, safe.right, safe.bottom)
                androidx.core.view.WindowInsetsCompat.CONSUMED
            }
            val hideControlsRunnable = Runnable { hud.showControls(false) }
            fun resetAutoHideTimer() {
                uiHandler.removeCallbacks(hideControlsRunnable)
                uiHandler.postDelayed(hideControlsRunnable, if (host == null) 5000L else 2800L)
            }
            hud.onInteraction = ::resetAutoHideTimer
            if (host != null) hud.updateMode()
            fun setControlsShown(show: Boolean) {
                hud.showControls(show)
                if (show != hud.controlsShown) return
                if (show) {
                    resetAutoHideTimer()
                    hud.play.requestFocus()
                } else uiHandler.removeCallbacks(hideControlsRunnable)
            }

            // Double-Tap Seek Bubble Helper
            var accumSeekDelta = 0
            var lastSeekDir = 0
            val hideSeekBubbleRunnable = Runnable {
                seekBubbleContainer.visibility = View.GONE
                accumSeekDelta = 0
                lastSeekDir = 0
            }
            fun showAnimatedSeekBubble(deltaSec: Int) {
                // Inline portrait uses the same non-interactive pill as the main player.
                if (hud.portrait) {
                    host?.signal(if (deltaSec > 0) "seekForward" else "seekBack")
                    return
                }
                val dir = if (deltaSec >= 0) 1 else -1
                if (lastSeekDir != dir) {
                    accumSeekDelta = 0
                    lastSeekDir = dir
                }
                accumSeekDelta += deltaSec
                seekBubbleIcon.text = if (dir > 0) "↻" else "↺"
                seekBubbleText.text = if (accumSeekDelta > 0) "+${accumSeekDelta}s" else "${accumSeekDelta}s"
                val lp = seekBubbleCard.layoutParams as FrameLayout.LayoutParams
                lp.gravity = Gravity.CENTER_VERTICAL or (if (dir > 0) Gravity.END else Gravity.START)
                seekBubbleCard.layoutParams = lp
                seekBubbleContainer.visibility = View.VISIBLE
                uiHandler.removeCallbacks(hideSeekBubbleRunnable)
                uiHandler.postDelayed(hideSeekBubbleRunnable, 850L)
            }

            // Player Action Callbacks
            var onSeekDelta: ((Int) -> Unit)? = null
            var onTogglePlay: (() -> Unit)? = null

            hud.rewind.setOnClickListener {
                resetAutoHideTimer()
                onSeekDelta?.invoke(-10)
                showAnimatedSeekBubble(-10)
            }
            hud.forward.setOnClickListener {
                resetAutoHideTimer()
                onSeekDelta?.invoke(10)
                showAnimatedSeekBubble(10)
            }
            hud.play.setOnClickListener {
                resetAutoHideTimer()
                onTogglePlay?.invoke()
            }
            var videoAspect = 16f / 9f
            var directSurface: SurfaceView? = null
            fun layoutPicture() {
                val width = playerStage.width
                val height = playerStage.height
                if (width <= 0 || height <= 0) return
                val viewportAspect = width.toFloat() / height
                directSurface?.let { surface ->
                    val fitWidth = minOf(width, (height * videoAspect).roundToInt()).coerceAtLeast(1)
                    val fitHeight = minOf(height, (width / videoAspect).roundToInt()).coerceAtLeast(1)
                    if (surface.layoutParams.width != fitWidth || surface.layoutParams.height != fitHeight) {
                        surface.layoutParams = FrameLayout.LayoutParams(fitWidth, fitHeight, Gravity.CENTER)
                    }
                }
                val scale = if (isZoomed) maxOf(videoAspect / viewportAspect, viewportAspect / videoAspect) else 1f
                if (playerStage.scaleX != scale) playerStage.scaleX = scale
                if (playerStage.scaleY != scale) playerStage.scaleY = scale
            }
            playerStage.addOnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
                if (r - l != or - ol || b - t != ob - ot) layoutPicture()
            }
            hud.fit.setOnClickListener {
                if (hud.portrait) {
                    host?.signal("fullscreen")
                    return@setOnClickListener
                }
                resetAutoHideTimer()
                isZoomed = !isZoomed
                layoutPicture()
                hud.showFit(isZoomed)
            }

            // Touch & Gesture Layer (Single Tap = Controls Toggle, Double Tap Left/Right = ±10s, Vertical Swipe = Brightness/Volume)
            val audioManager = activity.getSystemService(android.content.Context.AUDIO_SERVICE) as android.media.AudioManager
            val hideHudRunnable = Runnable {
                gestureHudPill.animate().alpha(0f).setDuration(160).withEndAction {
                    gestureHudPill.visibility = View.GONE
                }.start()
            }

            val gestureDetector = android.view.GestureDetector(activity, object : android.view.GestureDetector.SimpleOnGestureListener() {
                override fun onDown(e: android.view.MotionEvent): Boolean = true

                override fun onSingleTapConfirmed(e: android.view.MotionEvent): Boolean {
                    if (hud.settingsOpen) {
                        hud.closeSettings()
                        resetAutoHideTimer()
                        return true
                    }
                    setControlsShown(!hud.controlsShown)
                    return true
                }

                override fun onDoubleTap(e: android.view.MotionEvent): Boolean {
                    val w = root.width.coerceAtLeast(1)
                    val isRight = e.x >= (w / 2f)
                    val delta = if (isRight) 10 else -10
                    onSeekDelta?.invoke(delta)
                    showAnimatedSeekBubble(delta)
                    return true
                }
            })

            val playbackWindow = dialog?.window ?: activity.window
            val music = android.media.AudioManager.STREAM_MUSIC
            var startX = 0f
            var startY = 0f
            var initial = 0f
            var brightness = false
            var maxVolume = 1
            var lastVolume = 0
            var eligible = false
            var adjusting = false
            val touchOverlay = View(activity).apply {
                layoutParams = FrameLayout.LayoutParams(-1, -1)
                setOnTouchListener { _, event ->
                    gestureDetector.onTouchEvent(event)
                    if (hud.portrait) return@setOnTouchListener true
                    // The outer UI-thread pan owns navigation. Keep this contact
                    // bound to its original mode and side even if the HUD changes.
                    when (event.actionMasked) {
                        android.view.MotionEvent.ACTION_DOWN -> {
                            uiHandler.removeCallbacks(hideControlsRunnable)
                            eligible = !hud.controlsShown && !hud.settingsOpen
                            adjusting = false
                            if (!eligible) return@setOnTouchListener true
                            startY = event.rawY
                            startX = event.rawX
                            brightness = event.x < root.width / 2f
                            if (brightness) {
                                val current = playbackWindow.attributes.screenBrightness
                                initial = if (current in 0f..1f) current else android.provider.Settings.System.getInt(
                                    activity.contentResolver, android.provider.Settings.System.SCREEN_BRIGHTNESS, 128
                                ) / 255f
                            } else {
                                maxVolume = audioManager.getStreamMaxVolume(music).coerceAtLeast(1)
                                lastVolume = audioManager.getStreamVolume(music)
                                initial = lastVolume.toFloat() / maxVolume
                            }
                        }
                        android.view.MotionEvent.ACTION_POINTER_DOWN -> eligible = false
                        android.view.MotionEvent.ACTION_MOVE -> {
                            if (!eligible || hud.controlsShown || hud.settingsOpen) return@setOnTouchListener true
                            val dy = event.rawY - startY
                            if (!adjusting) {
                                if (kotlin.math.abs(event.rawX - startX) > dp(14)) eligible = false
                                if (!eligible || kotlin.math.abs(dy) < dp(9)) return@setOnTouchListener true
                                adjusting = true
                                uiHandler.removeCallbacks(hideHudRunnable)
                                gestureHudPill.animate().cancel()
                                gestureHudPill.alpha = 1f
                                gestureHudPill.layoutParams = (gestureHudPill.layoutParams as FrameLayout.LayoutParams).apply {
                                    gravity = Gravity.CENTER_VERTICAL or (if (brightness) Gravity.START else Gravity.END)
                                }
                                gestureHudIcon.text = if (brightness) "☀" else "🔊"
                                gestureHudPill.visibility = View.VISIBLE
                            }
                            val value = (initial - dy / (root.height.coerceAtLeast(1) * 0.60f))
                                .coerceIn(if (brightness) 0.01f else 0f, 1f)
                            if (brightness) {
                                playbackWindow.attributes = playbackWindow.attributes.apply { screenBrightness = value }
                            } else {
                                val step = (value * maxVolume).roundToInt()
                                if (step != lastVolume) {
                                    lastVolume = step
                                    runCatching { audioManager.setStreamVolume(music, step, 0) }
                                }
                            }
                            gestureBarFill.scaleY = value
                            gestureHudPct.text = "${(value * 100).roundToInt()}%"
                        }
                        android.view.MotionEvent.ACTION_UP, android.view.MotionEvent.ACTION_CANCEL -> {
                            if (adjusting) uiHandler.postDelayed(hideHudRunnable, 600L)
                            if (hud.controlsShown) resetAutoHideTimer()
                            eligible = false
                            adjusting = false
                        }
                    }
                    true
                }
            }
            // The controls receive presses first; the picture receives gestures in the gaps.
            root.addView(touchOverlay, 1)

            // TV D-Pad Remote Key Support
            dialog?.setOnKeyListener { _, keyCode, event ->
                if (event.action == android.view.KeyEvent.ACTION_DOWN) {
                    if (keyCode == android.view.KeyEvent.KEYCODE_BACK) {
                        if (hud.settingsOpen) {
                            hud.closeSettings()
                            resetAutoHideTimer()
                            return@setOnKeyListener true
                        }
                        dialog.dismiss()
                        return@setOnKeyListener true
                    }
                    if (keyCode == android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                        onTogglePlay?.invoke()
                        return@setOnKeyListener true
                    }
                    if (keyCode == android.view.KeyEvent.KEYCODE_MEDIA_REWIND) {
                        onSeekDelta?.invoke(-10)
                        showAnimatedSeekBubble(-10)
                        return@setOnKeyListener true
                    }
                    if (keyCode == android.view.KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                        onSeekDelta?.invoke(10)
                        showAnimatedSeekBubble(10)
                        return@setOnKeyListener true
                    }
                    if (hud.settingsOpen) return@setOnKeyListener false
                    if (!hud.controlsShown) {
                        if (keyCode == android.view.KeyEvent.KEYCODE_DPAD_LEFT) {
                            onSeekDelta?.invoke(-10)
                            showAnimatedSeekBubble(-10)
                            return@setOnKeyListener true
                        } else if (keyCode == android.view.KeyEvent.KEYCODE_DPAD_RIGHT) {
                            onSeekDelta?.invoke(10)
                            showAnimatedSeekBubble(10)
                            return@setOnKeyListener true
                        } else if (keyCode == android.view.KeyEvent.KEYCODE_DPAD_CENTER ||
                            keyCode == android.view.KeyEvent.KEYCODE_ENTER ||
                            keyCode == android.view.KeyEvent.KEYCODE_DPAD_UP ||
                            keyCode == android.view.KeyEvent.KEYCODE_DPAD_DOWN
                        ) {
                            setControlsShown(true)
                            return@setOnKeyListener true
                        }
                    } else {
                        resetAutoHideTimer()
                    }
                }
                false
            }

            if (host == null) dialog?.setContentView(root) else host.addView(root, -1, -1)

            var mediaPlayer: MediaPlayer? = null
            fun releaseDirectPlayer() {
                val previous = mediaPlayer ?: return
                mediaPlayer = null
                // Ignore late callbacks and detach the holder before codec shutdown.
                runCatching { previous.setDisplay(null) }
                runCatching { previous.stop() }
                runCatching { previous.release() }
            }

            var activeWebView: WebView? = null

            fun updateBadgesUI() = hud.metadata(activeQualityLabel, activeLangLabel)
            hud.onLanguage = { hud.option(activeLangLabel, true) }
            updateBadgesUI()

            if (info.engine == "IMDB_DIRECT" && info.directStreams.isNotEmpty()) {
                val streams = info.directStreams
                activeQualityLabel = streams.first().label
                updateBadgesUI()

                val surfaceView = SurfaceView(activity).apply {
                    layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        Gravity.CENTER
                    )
                }
                directSurface = surfaceView
                playerStage.addView(surfaceView)

                var activeIdx = 0
                var prepared = false
                var isSeeking = false
                var resumeMs = 0

                fun loadDirectStream(idx: Int, seekToMs: Int) {
                    activeIdx = idx
                    resumeMs = seekToMs
                    activeQualityLabel = streams[idx].label
                    updateBadgesUI()
                    hud.buffering("Loading trailer...")
                    prepared = false
                    releaseDirectPlayer()

                    val mp = MediaPlayer()
                    mediaPlayer = mp
                    mp.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .build()
                    )
                    mp.setOnVideoSizeChangedListener { current, width, height ->
                        if (current === mediaPlayer && width > 0 && height > 0) {
                            videoAspect = width.toFloat() / height
                            layoutPicture()
                            hud.qualityBadge.text = "${height}p"
                        }
                    }
                    mp.setOnInfoListener { source, what, _ ->
                        if (source === mediaPlayer && prepared) when (what) {
                            MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START -> host?.cover(false)
                            MediaPlayer.MEDIA_INFO_BUFFERING_START -> hud.buffering("Buffering...")
                            MediaPlayer.MEDIA_INFO_BUFFERING_END -> hud.buffering(null)
                        }
                        false
                    }
                    mp.setDisplay(surfaceView.holder)
                    mp.setOnPreparedListener {
                        if (mp !== mediaPlayer) return@setOnPreparedListener
                        prepared = true
                        hud.buffering(null)
                        if (resumeMs > 0) mp.seekTo(resumeMs)
                        mp.start()
                        hud.playing(true)
                        resetAutoHideTimer()
                    }
                    if (host != null) mp.setOnErrorListener { source, _, _ ->
                        if (source === mediaPlayer) host.signal("failure")
                        true
                    }
                    mp.setOnCompletionListener {
                        hud.playing(false)
                        setControlsShown(true)
                    }
                    try {
                        mp.setDataSource(streams[idx].videoUrl)
                        mp.prepareAsync()
                    } catch (_: Throwable) {
                        host?.signal("failure")
                        hud.buffering(null)
                    }
                }

                onTogglePlay = {
                    val mp = mediaPlayer
                    if (mp != null && prepared) {
                        if (mp.isPlaying) {
                            mp.pause()
                            hud.playing(false)
                        } else {
                            mp.start()
                            hud.playing(true)
                        }
                    }
                }
                onSeekDelta = { delta ->
                    val mp = mediaPlayer
                    if (mp != null && prepared) {
                        mp.seekTo((mp.currentPosition + delta * 1000).coerceIn(0, mp.duration.coerceAtLeast(0)))
                    }
                }
                hud.onQuality = {
                    for (i in streams.indices) hud.option(streams[i].label, i == activeIdx) {
                        hud.closeSettings()
                        if (i != activeIdx) {
                            val position = runCatching { if (prepared) mediaPlayer?.currentPosition ?: 0 else 0 }.getOrDefault(0)
                            loadDirectStream(i, position)
                        }
                    }
                }

                hud.seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(sb: SeekBar?, p: Int, f: Boolean) {}
                    override fun onStartTrackingTouch(sb: SeekBar?) { isSeeking = true }
                    override fun onStopTrackingTouch(sb: SeekBar?) {
                        isSeeking = false
                        val mp = mediaPlayer ?: return
                        if (prepared && sb != null && mp.duration > 0) {
                            mp.seekTo(((sb.progress.toLong() * mp.duration) / 1000L).toInt())
                        }
                        resetAutoHideTimer()
                    }
                })

                val progressRunner = object : Runnable {
                    override fun run() {
                        val mp = mediaPlayer
                        if (mp != null && prepared && !isSeeking) {
                            try {
                                val pos = mp.currentPosition
                                val dur = mp.duration
                                if (dur > 0) {
                                    hud.seek.progress = ((pos.toLong() * 1000L) / dur).toInt()
                                    hud.elapsed.text = formatTimeSec(pos / 1000)
                                    hud.remaining.text = "-${formatTimeSec(((dur - pos).coerceAtLeast(0)) / 1000)}"
                                }
                            } catch (_: Throwable) {}
                        }
                        uiHandler.postDelayed(this, 400)
                    }
                }

                surfaceView.holder.addCallback(object : SurfaceHolder.Callback {
                    override fun surfaceCreated(holder: SurfaceHolder) {
                        if (mediaPlayer == null) loadDirectStream(activeIdx, resumeMs)
                        else mediaPlayer?.setDisplay(holder)
                        uiHandler.post(progressRunner)
                    }
                    override fun surfaceChanged(h: SurfaceHolder, f: Int, w: Int, ht: Int) {}
                    override fun surfaceDestroyed(h: SurfaceHolder) {
                        uiHandler.removeCallbacks(progressRunner)
                        mediaPlayer?.setDisplay(null)
                        try { if (prepared) resumeMs = mediaPlayer?.currentPosition ?: 0 } catch (_: Throwable) {}
                    }
                })
            } else {
                // GDStream owns the controls. The active embed supplies its actual renditions.
                var isSeeking = false
                var totalDurationSec = 0
                val qualityLabels = mapOf("auto" to "Auto", "highres" to "High resolution",
                    "hd4320" to "4320p 8K", "hd2160" to "2160p 4K",
                    "hd1440" to "1440p QHD", "hd1080" to "1080p FHD", "hd720" to "720p HD",
                    "large" to "480p", "medium" to "360p", "small" to "240p", "tiny" to "144p")

                var qualityLock = "auto"
                var requestId: String? = null
                var native: OnyxTrailerPlayerView? = null
                var generation = 0
                val blockedIds = mutableSetOf<String>()
                lateinit var retryLanguage: () -> Unit
                var pendingMount: Runnable? = null
                fun disposeWebView() {
                    val view = activeWebView ?: return
                    activeWebView = null
                    view.webChromeClient = null
                    view.webViewClient = WebViewClient()
                    try {
                        view.stopLoading()
                        view.loadUrl("about:blank")
                        view.onPause()
                    } finally {
                        playerStage.removeView(view)
                        view.destroy()
                    }
                }
                fun clearEngine() {
                    generation++
                    pendingMount?.let { root.removeCallbacks(it) }
                    pendingMount = null
                    trailerRequests.cancel(requestId)
                    requestId = null
                    onSeekDelta = null
                    onTogglePlay = null
                    hud.seek.setOnSeekBarChangeListener(null)
                    hud.onQuality = { hud.option("Loading qualities…") }
                    native?.let { view ->
                        native = null
                        view.emit = { _, _ -> }
                        view.release()
                        playerStage.removeView(view)
                    }
                    disposeWebView()
                    hud.restriction(null)
                }
                clearTrailerSession = {
                    clearTrailerSession = {}
                    clearEngine()
                }
                fun mountWeb(startSeconds: Int, initialQuality: String, initialPaused: Boolean, controlsScript: String) {
                    appendDebugLog("TRAILER_FALLBACK_WEBVIEW", "videoId=$currentVideoId quality=$initialQuality start=$startSeconds")
                    var pageGeneration = 0
                    var sheetRequest = 0
                    var recoverySeed: JSONObject? = null
                    var responsiveGeneration = -1
                    val origin = "https://${activity.packageName}"
                    val posterClient = object : WebChromeClient() {
                        private val blankPoster = android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888)
                        override fun getDefaultVideoPoster(): android.graphics.Bitmap = blankPoster
                    }
                    val embedClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                            request.isForMainFrame && (request.url.scheme != "https" ||
                                request.url.host != "www.youtube.com" || request.url.path != "/embed/$currentVideoId")

                        private fun presentEmbed(view: WebView, url: String, finished: Boolean) {
                            if (view !== activeWebView || view.visibility == View.VISIBLE ||
                                android.net.Uri.parse(url).path != "/embed/$currentVideoId") return
                            val generation = pageGeneration
                            val expected = JSONObject.quote(currentVideoId)
                            view.evaluateJavascript("window.onyxTrailerStart = ${JSONObject().put("quality", initialQuality).put("paused", initialPaused)}; window.onyxTrailerRecovery = ${recoverySeed ?: "null"};\n" + controlsScript) { installed ->
                                if (generation != pageGeneration || activeWebView !== view) return@evaluateJavascript
                                // A completed error page must also be visible if the embed could not initialize.
                                if (installed != expected && !finished) return@evaluateJavascript
                                view.postVisualStateCallback(generation.toLong(), object : WebView.VisualStateCallback() {
                                    override fun onComplete(requestId: Long) {
                                        if (generation == pageGeneration && activeWebView === view) {
                                            view.visibility = View.VISIBLE
                                            hud.buffering(null)
                                        }
                                    }
                                })
                            }
                        }

                        override fun onPageCommitVisible(view: WebView, url: String) = presentEmbed(view, url, false)
                        override fun onPageFinished(view: WebView, url: String) = presentEmbed(view, url, true)
                    }
                    fun createWebView() = WebView(activity).apply {
                        setBackgroundColor(Color.BLACK)
                        isClickable = false
                        isFocusable = false
                        layoutParams = FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            Gravity.CENTER
                        )
                        settings.javaScriptEnabled = true
                        settings.mediaPlaybackRequiresUserGesture = false
                        settings.domStorageEnabled = true
                        settings.cacheMode = WebSettings.LOAD_DEFAULT
                        android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                        webChromeClient = posterClient
                        webViewClient = embedClient
                    }
                    var webView = createWebView()
                    activeWebView = webView
                    playerStage.addView(webView)
                    fun loadTrailer(id: String, seed: JSONObject? = null) {
                        recoverySeed = seed
                        pageGeneration++
                        sheetRequest++
                        webView.visibility = View.INVISIBLE
                        hud.buffering("Loading trailer...")
                        totalDurationSec = 0
                        hud.seek.progress = 0
                        val start = seed?.optInt("startSeconds") ?: startSeconds
                        val quality = seed?.optString("requested") ?: initialQuality
                        val url = "https://www.youtube.com/embed/${android.net.Uri.encode(id)}" +
                            "?autoplay=${if (initialPaused && seed == null) 0 else 1}&controls=0&disablekb=1&playsinline=1&fs=0&rel=0" +
                            "&origin=${android.net.Uri.encode(origin)}&start=$start&vq=${android.net.Uri.encode(quality)}"
                        appendDebugLog("TRAILER_INIT", "videoId=$id host=www.youtube.com origin=$origin layerType=window requested=$quality")
                        webView.loadUrl(url, mapOf("Referer" to "$origin/"))
                        if (seed != null) {
                            val generation = pageGeneration
                            uiHandler.postDelayed({
                                if (activeWebView === webView && generation == pageGeneration && responsiveGeneration != generation) {
                                    appendDebugLog("TRAILER_RECOVERY", "videoId=$id attempt=2 outcome=failed reason=no-bridge start=$start requested=$quality")
                                }
                            }, 20000L)
                        }
                    }

                    fun remountTrailer(recovery: JSONObject) {
                        disposeWebView()
                        webView = createWebView()
                        activeWebView = webView
                        playerStage.addView(webView)
                        loadTrailer(currentVideoId, JSONObject()
                            .put("requested", recovery.optString("requested", "auto"))
                            .put("startSeconds", recovery.optInt("startSeconds").coerceAtLeast(0)))
                    }

                    // If the in-player reload also takes down the bridge, its JS deadline cannot report back.
                    var silentBridgeTimeout: Runnable? = null
                    fun cancelBridgeTimeout() {
                        silentBridgeTimeout?.let { uiHandler.removeCallbacks(it) }
                        silentBridgeTimeout = null
                    }

                    val progressRunner = object : Runnable {
                        private var polling = -1
                        override fun run() {
                            if (activeWebView !== webView) return
                            uiHandler.postDelayed(this, 400)
                            val generation = pageGeneration
                            if (polling == generation) return
                            polling = generation
                            webView.evaluateJavascript("window.gdTrailer?.status()") { result ->
                                if (polling == generation) polling = -1
                                if (generation == pageGeneration && activeWebView === webView) {
                                    val state = runCatching { JSONObject(result) }.getOrNull()
                                    if (state?.optString("videoId") == currentVideoId) {
                                        responsiveGeneration = generation
                                        state.optJSONObject("stall")?.let { appendDebugLog("TRAILER_STALL", "videoId=$currentVideoId $it") }
                                        state.optJSONObject("error")?.let { error ->
                                            appendDebugLog("TRAILER_ERROR", "videoId=$currentVideoId $error")
                                            if (error.optInt("errorCode") in listOf(101, 150, 152) && blockedIds.add(currentVideoId)) {
                                                retryLanguage()
                                                return@evaluateJavascript
                                            }
                                        }
                                        val recovery = state.optJSONObject("recovery")
                                        if (recovery != null) {
                                            appendDebugLog("TRAILER_RECOVERY", "videoId=$currentVideoId $recovery")
                                            when (recovery.optString("outcome")) {
                                                "reload" -> {
                                                    cancelBridgeTimeout()
                                                    val timeout = Runnable {
                                                        if (pageGeneration == generation && activeWebView === webView && webView.windowVisibility == View.VISIBLE) {
                                                            appendDebugLog("TRAILER_RECOVERY", "videoId=$currentVideoId attempt=2 outcome=remount reason=no-bridge start=${recovery.optInt("startSeconds")} requested=${recovery.optString("requested")}")
                                                            remountTrailer(recovery)
                                                        }
                                                    }
                                                    silentBridgeTimeout = timeout
                                                    uiHandler.postDelayed(timeout, 5200L)
                                                }
                                                "remount" -> {
                                                    cancelBridgeTimeout()
                                                    remountTrailer(recovery)
                                                    return@evaluateJavascript
                                                }
                                                "playing", "failed" -> {
                                                    cancelBridgeTimeout()
                                                    recoverySeed = null
                                                }
                                            }
                                        }
                                        val c = state.optInt("time").coerceAtLeast(0)
                                        val d = state.optInt("duration").coerceAtLeast(0)
                                        totalDurationSec = d
                                        val aspect = state.optDouble("aspect").toFloat()
                                        if (aspect.isFinite() && aspect > 0 && videoAspect != aspect) {
                                            videoAspect = aspect
                                            layoutPicture()
                                        }
                                        hud.playing(state.optBoolean("playing"))
                                        if (webView.visibility == View.VISIBLE) {
                                            if (d > 0 && !state.optBoolean("buffering")) host?.cover(false)
                                            hud.buffering(if (state.optBoolean("buffering")) "Buffering..." else null)
                                        }
                                        if (d > 0 && !isSeeking) {
                                            val progress = ((c.toLong() * 1000L) / d).toInt()
                                            val elapsed = formatTimeSec(c)
                                            val remaining = "-" + formatTimeSec((d - c).coerceAtLeast(0))
                                            if (hud.seek.progress != progress) hud.seek.progress = progress
                                            if (hud.elapsed.text != elapsed) hud.elapsed.text = elapsed
                                            if (hud.remaining.text != remaining) hud.remaining.text = remaining
                                        }
                                        val quality = qualityLabels[state.optString("quality")]
                                        if (quality != null && quality != activeQualityLabel) {
                                            activeQualityLabel = quality
                                            appendDebugLog("TRAILER_QUALITY", "language=$activeLangLabel videoId=$currentVideoId quality=$quality")
                                            updateBadgesUI()
                                        }
                                    }
                                }
                            }
                        }
                    }
                    onTogglePlay = {
                        cancelBridgeTimeout()
                        webView.evaluateJavascript("window.gdTrailer?.toggle()", null)
                    }
                    onSeekDelta = { delta -> webView.evaluateJavascript("window.gdTrailer?.seek($delta, true, ${!hud.portrait})", null) }

                    fun openQualitySheet() {
                        val id = currentVideoId
                        val request = ++sheetRequest
                        fun isOpen() = activeWebView === webView && request == sheetRequest &&
                            hud.showingQuality()
                        hud.clearRows()
                        hud.option("Loading qualities…")
                        fun query(attempt: Int) {
                            if (!isOpen()) return
                            webView.evaluateJavascript("window.gdTrailer?.qualities()") { result ->
                                if (!isOpen()) return@evaluateJavascript
                                val menu = runCatching { JSONObject(result) }.getOrNull()
                                val levels = menu?.takeIf { it.optString("videoId") == id }?.optJSONArray("levels")
                                if (levels == null || levels.length() == 0) {
                                    if (attempt < 6) uiHandler.postDelayed({ query(attempt + 1) }, 300)
                                    else {
                                        hud.clearRows()
                                        hud.option("Qualities unavailable · Retry") { openQualitySheet() }
                                    }
                                    return@evaluateJavascript
                                }
                                hud.clearRows()
                                for (i in 0 until levels.length()) {
                                    val key = levels.getString(i)
                                    hud.option(qualityLabels[key] ?: key, key == menu.optString("requested")) {
                                        val cmd = "window.gdTrailer?.choose(${JSONObject.quote(id)}, ${JSONObject.quote(key)})"
                                        webView.evaluateJavascript(cmd) choose@{ applied ->
                                            if (!isOpen()) return@choose
                                            if (applied == "true") {
                                                if (key in qualityLabels) qualityLock = key
                                                appendDebugLog("TRAILER_QUALITY_SELECT", "language=$activeLangLabel videoId=$id requested=$key")
                                                hud.closeSettings()
                                                resetAutoHideTimer()
                                            } else openQualitySheet()
                                        }
                                    }
                                }
                            }
                        }
                        query(0)
                    }
                    hud.onQuality = ::openQualitySheet
                    loadTrailer(currentVideoId)
                    uiHandler.post(progressRunner)

                    hud.seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                        override fun onProgressChanged(sb: SeekBar?, p: Int, f: Boolean) {}
                        override fun onStartTrackingTouch(sb: SeekBar?) { isSeeking = true }
                        override fun onStopTrackingTouch(sb: SeekBar?) {
                            isSeeking = false
                            if (sb != null && totalDurationSec > 0) {
                                val targetSec = (sb.progress.toLong() * totalDurationSec) / 1000L
                                webView.evaluateJavascript("window.gdTrailer?.seek($targetSec, false)", null)
                            }
                            resetAutoHideTimer()
                        }
                    })
                }
                // The dialog is native: the React press can finish before the window has
                // entered landscape. Delay only the remaining entrance animation, then yield
                // the traversal before constructing Chromium. Later fallbacks skip this delay.
                val enterUntil = android.os.SystemClock.uptimeMillis() +
                    activity.resources.getInteger(android.R.integer.config_shortAnimTime)
                fun openWeb(startSeconds: Int, initialQuality: String, initialPaused: Boolean) {
                    clearEngine()
                    val ticket = generation
                    fun current() = generation == ticket && (dialog?.isShowing ?: (host?.hud === hud)) && !activity.isFinishing && !activity.isDestroyed
                    ioExecutor.execute {
                        val script = runCatching { trailerControlsScript }.getOrNull()
                        uiHandler.post {
                            if (!current()) return@post
                            if (script == null) {
                                hud.buffering("Trailer unavailable")
                                return@post
                            }
                            val mount = Runnable {
                                root.post {
                                    if (current() && root.isAttachedToWindow) {
                                        pendingMount = null
                                        mountWeb(startSeconds, initialQuality, initialPaused, script)
                                    }
                                }
                            }
                            pendingMount = mount
                            root.postOnAnimationDelayed(mount, (enterUntil - android.os.SystemClock.uptimeMillis()).coerceAtLeast(0))
                        }
                    }
                }
                fun openNative(streams: JSONArray) {
                    val renditions = (0 until streams.length()).mapNotNull { streams.optJSONObject(it) }
                    val initial = if (qualityLock == "auto") renditions.firstOrNull()
                        else renditions.find { it.optString("quality") == qualityLock }
                    if (initial == null) { openWeb(0, qualityLock, false); return }
                    val view = OnyxTrailerPlayerView(activity)
                    native = view
                    view.firstFrame = { if (native === view) host?.cover(false) }
                    playerStage.addView(view, FrameLayout.LayoutParams(-1, -1, Gravity.CENTER))
                    var selected: JSONObject = initial
                    fun playTrack(track: JSONObject, position: Long) {
                        selected = track
                        val key = track.getString("quality")
                        activeQualityLabel = qualityLabels[key] ?: "${track.optInt("height")}p"
                        updateBadgesUI()
                        hud.buffering("Loading trailer...")
                        try {
                            val headers = track.getJSONObject("headers")
                            view.applySource(TrailerSource(track.getString("videoUrl"), track.optString("audioUrl").ifBlank { null },
                                mapOf("User-Agent" to headers.getString("User-Agent"))), position)
                        } catch (error: Exception) {
                            appendDebugLog("TRAILER_NATIVE_ERROR", "videoId=$currentVideoId prepare=${error.javaClass.simpleName}")
                            openWeb((position / 1000).toInt(), key, view.paused)
                        }
                    }
                    view.emit = events@{ event, data ->
                        if (native !== view) return@events
                        when (event) {
                            "onLoad" -> {
                                val w = data.getInt("videoWidth")
                                val h = data.getInt("videoHeight")
                                if (w > 0 && h > 0) { videoAspect = w.toFloat() / h; layoutPicture() }
                            }
                            "onProgress" -> if (!isSeeking && view.duration > 0) {
                                hud.seek.progress = (view.position * 1000 / view.duration).toInt()
                                hud.elapsed.text = formatTimeSec((view.position / 1000).toInt())
                                hud.remaining.text = "-" + formatTimeSec(((view.duration - view.position).coerceAtLeast(0) / 1000).toInt())
                            }
                            "onBuffer" -> hud.buffering(if (data.getBoolean("isBuffering")) "Buffering..." else null)
                            "onEnd" -> { hud.playing(false); setControlsShown(true) }
                            "onError" -> {
                                val position = (view.position / 1000).toInt()
                                val failedTrack = selected
                                appendDebugLog("TRAILER_NATIVE_ERROR", "videoId=$currentVideoId code=${data.getString("code")}")
                                // Leave the Media3 listener dispatch before releasing its player.
                                uiHandler.post { if (native === view && selected === failedTrack) openWeb(position, selected.getString("quality"), view.paused) }
                            }
                        }
                    }
                    hud.playing(true)
                    onTogglePlay = {
                        if (view.ended) { view.seek(0); view.paused = false }
                        else view.paused = !view.paused
                        hud.playing(!view.paused)
                    }
                    onSeekDelta = { delta -> view.seek(view.position + delta * 1000L) }
                    hud.seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                        override fun onProgressChanged(sb: SeekBar?, p: Int, f: Boolean) {}
                        override fun onStartTrackingTouch(sb: SeekBar?) { isSeeking = true }
                        override fun onStopTrackingTouch(sb: SeekBar) {
                            isSeeking = false
                            view.seek(view.duration * sb.progress / 1000)
                            resetAutoHideTimer()
                        }
                    })
                    hud.onQuality = {
                        renditions.forEach { track ->
                            val quality = track.getString("quality")
                            hud.option(qualityLabels[quality] ?: "${track.optInt("height")}p", track === selected) {
                                hud.closeSettings()
                                qualityLock = quality
                                if (selected !== track) playTrack(track, view.position)
                            }
                        }
                    }
                    playTrack(initial, 0)
                }

                fun selectLanguage(opt: TrailerLanguageOption) {
                    clearEngine()
                    isSeeking = false
                    videoAspect = 16f / 9f
                    layoutPicture()
                    activeLangLabel = opt.langName
                    activeQualityLabel = qualityLabels[qualityLock] ?: qualityLock
                    currentVideoId = opt.videoId
                    updateBadgesUI()
                    hud.seek.progress = 0
                    hud.elapsed.text = formatTimeSec(0)
                    hud.remaining.text = ""
                    hud.buffering("Loading trailer...")
                    val pending = generation
                    requestId = trailerRequests.start(title, info.year, opt.langName, listOf(opt.videoId) + opt.alternates, blockedIds, qualityLock) { result ->
                        if (generation == pending) {
                            requestId = null
                            currentVideoId = result?.optString("videoId")?.takeIf { it.matches(Regex("[A-Za-z0-9_-]{11}")) } ?: opt.videoId
                            when (result?.optString("engine")) {
                                "native" -> openNative(result.optJSONArray("streams") ?: JSONArray())
                                "restricted" -> {
                                    appendDebugLog("TRAILER_RESTRICTED", "videoId=$currentVideoId language=${opt.langName}")
                                    hud.restriction {
                                        val url = android.net.Uri.parse("https://www.youtube.com/watch?v=$currentVideoId")
                                        try {
                                            activity.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, url))
                                        } catch (_: android.content.ActivityNotFoundException) {
                                            android.widget.Toast.makeText(activity, "Install YouTube or a browser to open this trailer.", android.widget.Toast.LENGTH_SHORT).show()
                                        }
                                    }
                                }
                                else -> openWeb(0, qualityLock, false)
                            }
                        }
                    }
                    uiHandler.postDelayed({
                        if (generation == pending && trailerRequests.awaiting(requestId)) openWeb(0, qualityLock, false)
                    }, 8000L)
                }
                hud.onLanguage = {
                    info.languages.forEach { opt ->
                        hud.option(opt.label, opt.langName == activeLangLabel) {
                            hud.closeSettings()
                            if (opt.langName != activeLangLabel) {
                                blockedIds.clear()
                                selectLanguage(opt)
                            }
                        }
                    }
                }
                retryLanguage = { selectLanguage(info.languages.first { it.langName == activeLangLabel }) }
                selectLanguage(info.languages.first())

            }

            fun releaseTrailer() {
                clearTrailerSession()
                uiHandler.removeCallbacksAndMessages(null)
                releaseDirectPlayer()
                if (host == null) try {
                    activity.requestedOrientation = prevOrientation
                } catch (_: Throwable) {}
            }

            if (dialog != null) {
                dialog.setOnDismissListener { releaseTrailer() }
                dialog.window?.apply {
                    decorView.setPadding(0, 0, 0, 0)
                    setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                }
                dialog.show()
            } else host?.dispose = ::releaseTrailer
            androidx.core.view.ViewCompat.requestApplyInsets(root)
            resetAutoHideTimer()
            if (promise != null) promise.resolve(true)
        }
    }

    // =========================================================================
    // 📀 BLU-RAY / DVD / DATA .ISO STREAMING ENGINE (FAST PARALLEL UDF 2.50)
    // =========================================================================
    private data class IsoFileEntry(
        val path: String,
        val name: String,
        val isDir: Boolean,
        val size: Long,
        val extents: List<Pair<Long, Long>>
    )

    private fun readUInt16BE(b: ByteArray, off: Int): Int {
        if (off + 2 > b.size) return 0
        return ((b[off].toInt() and 0xFF) shl 8) or (b[off + 1].toInt() and 0xFF)
    }

    private fun readUInt32BE(b: ByteArray, off: Int): Long {
        if (off + 4 > b.size) return 0L
        return ((b[off].toLong() and 0xFFL) shl 24) or
            ((b[off + 1].toLong() and 0xFFL) shl 16) or
            ((b[off + 2].toLong() and 0xFFL) shl 8) or
            (b[off + 3].toLong() and 0xFFL)
    }

    private fun cleanIsoDisplayTitle(isoUrl: String): String {
        return try {
            val fragName = isoUrl.substringAfter("#name=", "")
            val rawCandidate = if (fragName.isNotEmpty()) {
                java.net.URLDecoder.decode(fragName, "UTF-8")
            } else {
                val pathPart = java.net.URLDecoder.decode(
                    isoUrl.substringBefore("#").substringBefore("?").substringAfterLast('/'),
                    "UTF-8"
                )
                if (pathPart.equals("download.aspx", ignoreCase = true) || pathPart.endsWith(".aspx", ignoreCase = true) || pathPart.endsWith(".php", ignoreCase = true)) {
                    ""
                } else {
                    pathPart
                }
            }
            val base = rawCandidate.replace(Regex("\\.iso$", RegexOption.IGNORE_CASE), "").trim()
            if (base.isNotBlank() && base.length >= 2) base else "BluRay Disc"
        } catch (_: Throwable) {
            "BluRay Disc"
        }
    }

    private fun formatIsoDurationLabel(totalSec: Int): String {
        if (totalSec <= 0) return ""
        val h = totalSec / 3600
        val m = (totalSec % 3600) / 60
        return if (h > 0) String.format(Locale.US, "%dh%02dm", h, m) else String.format(Locale.US, "%dm", m)
    }

    private fun parseIsoDiscEntries(
        isoUrl: String,
        totalIsoSize: Long,
        port: Int,
        volDescProbe: ByteArray?,
        selection: DiscSelection? = null
    ): Pair<List<JSONObject>, String> {
        val t0 = System.currentTimeMillis()
        appendDebugLog("ISO_START", "Opening ISO size=$totalIsoSize url=${safeStreamUrl(isoUrl)}")
        val session = IsoReadSession()
        val cache = isoChunkCaches.acquire(isoUrl, session, totalIsoSize)
        try {
            val metadata = IsoMetadataReadAhead(totalIsoSize, cache, session, ioExecutor) { from, to, owner ->
                fetchIsoByteRange(isoUrl, from, to, owner)
            }
            return scanDisc(isoUrl, totalIsoSize, port, volDescProbe, t0, selection, metadata)
        } finally { session.cancel() }
    }

    private fun scanDisc(isoUrl: String, totalIsoSize: Long, port: Int, volDescProbe: ByteArray?, t0: Long, selection: DiscSelection?,
                         metadata: IsoMetadataReadAhead): Pair<List<JSONObject>, String> {
        // Walk the filesystem with one outstanding cache miss. Once indexed, keep parallel
        // reads for playlist/clip analysis and leave the playback window independent.
        fun directoryBytes(first: Long, last: Long) = metadata.read(first, last, parallel = false)
        val read: (Long, Long) -> ByteArray = { first, last -> metadata.read(first, last) }
        fun metadataBytes(entry: IsoFileEntry, maxBytes: Int) =
            IsoVirtualFile(entry.extents, false).readRaw(0, minOf(entry.size, maxBytes.toLong()).toInt(), read)
        val allFiles = ArrayList<IsoFileEntry>()
        var discLabel = ""
        var udfErr = ""
        var isoErr = ""

        try {
            val reader = UdfReader(totalIsoSize, ::directoryBytes)
            val udfFiles = reader.readTree().map { IsoFileEntry(it.path, it.path.substringAfterLast('/'), false, it.size, it.extents) }
            discLabel = reader.volumeLabel
            appendDebugLog("ISO_VOLUME_LABEL", discLabel)
            if (udfFiles.isNotEmpty()) {
                allFiles.addAll(udfFiles)
                appendDebugLog("ISO_UDF_OK", "Parsed ${udfFiles.size} media/playlist entries in ${System.currentTimeMillis() - t0}ms")
            } else {
                udfErr = "UDF 0 entries"
            }
        } catch (e: Throwable) {
            udfErr = "UDF: " + (e.message ?: e.javaClass.simpleName)
            appendDebugLog("ISO_UDF_ERR", udfErr)
        }

        if (allFiles.isEmpty()) {
            try {
                val isoFiles = parseIso9660Tree(::directoryBytes, totalIsoSize, volDescProbe)
                if (isoFiles.isNotEmpty()) {
                    allFiles.addAll(isoFiles)
                    appendDebugLog("ISO_9660_OK", "Parsed ${isoFiles.size} entries")
                } else {
                    isoErr = "ISO9660 0 entries"
                }
            } catch (e: Throwable) {
                isoErr = "ISO9660: " + (e.message ?: e.javaClass.simpleName)
                appendDebugLog("ISO_9660_ERR", isoErr)
            }
        }

        if (allFiles.isEmpty()) {
            val combined = listOf(udfErr, isoErr).filter { it.isNotEmpty() }.joinToString(" | ")
            appendDebugLog("ISO_FAIL", combined)
            return Pair(emptyList(), combined)
        }

        val discTitle = cleanIsoDisplayTitle(isoUrl)
        val outItems = ArrayList<JSONObject>()

        val m2tsMap = HashMap<String, IsoFileEntry>()
        val mplsList = ArrayList<IsoFileEntry>()
        val clpiMap = HashMap<String, IsoFileEntry>()
        for (f in allFiles) {
            if (f.isDir || f.size <= 0L || f.extents.isEmpty()) continue
            val upperPath = f.path.uppercase(Locale.ROOT)
            val upperName = f.name.uppercase(Locale.ROOT)
            if (upperPath.contains("BDMV/STREAM/") && upperName.endsWith(".M2TS")) {
                m2tsMap[upperName.substringBeforeLast('.')] = f
            } else if (upperPath.contains("BDMV/PLAYLIST/") && upperName.endsWith(".MPLS") && f.size <= 2L * 1024L * 1024L) {
                mplsList.add(f)
            } else if (upperPath.contains("BDMV/CLIPINF/") && upperName.endsWith(".CLPI") && f.size <= 8L * 1024L * 1024L) {
                clpiMap[upperName.substringBeforeLast('.')] = f
            }
        }
        appendDebugLog("ISO_BDMV_SCAN", "m2tsCount=${m2tsMap.size}, mplsCount=${mplsList.size}, clpiCount=${clpiMap.size}")

        if (m2tsMap.isNotEmpty() && selection?.vobGroup.isNullOrEmpty()) {
            val sidecars = allFiles.filter { !it.isDir && it.size in 1..8L * 1024 * 1024 &&
                it.extents.isNotEmpty() && (it.name.endsWith(".srt", true) || it.name.endsWith(".vtt", true)) }
                .map { BluRaySidecar(it.name, it.extents) }
            data class ResolvedPlaylist(
                val mplsName: String,
                val durationSec: Int,
                val totalBytes: Long,
                val segments: List<Pair<Long, Long>>,
                val clipSignature: String,
                val clips: List<BluRayPlaylist.Clip>,
                val specs: BluRayMplsSpecs.Result
            )

            val playlists = ArrayList<ResolvedPlaylist>()
            val seenSignatures = HashSet<String>()

            // Inspect every playlist, with bounded concurrency; file size is not feature size.
            val candidates = mplsList.filter { selection?.playlist.isNullOrEmpty() || it.name.equals(selection?.playlist, true) }
            for (batch in candidates.sortedBy { it.name }.chunked(6)) {
                val mplsFutures = batch.map { mpls ->
                    ioExecutor.submit<Pair<IsoFileEntry, ByteArray>> {
                        try {
                            Pair(mpls, metadataBytes(mpls, 2 * 1024 * 1024))
                        } catch (_: Throwable) {
                            Pair(mpls, ByteArray(0))
                        }
                    }
                }

                for (fut in mplsFutures) {
                    try {
                        val (mpls, mplsBytes) = fut.get()
                        if (mplsBytes.size < 32) continue
                        val sig = String(mplsBytes, 0, 8, StandardCharsets.US_ASCII)
                        if (!sig.startsWith("MPLS0")) continue

                        val playListStart = readUInt32BE(mplsBytes, 8).toInt()
                        if (playListStart <= 0 || playListStart + 10 > mplsBytes.size) continue
                        val numPlayItems = readUInt16BE(mplsBytes, playListStart + 6)
                        if (numPlayItems <= 0 || numPlayItems > 250) continue

                        var p = playListStart + 10
                        val clips = ArrayList<BluRayPlaylist.Clip>()
                        val clipSpecs = HashMap<String, BluRayMplsSpecs.Result>()
                        var valid = true

                        for (idx in 0 until numPlayItems) {
                            if (p + 22 > mplsBytes.size) { valid = false; break }
                            val itemLen = readUInt16BE(mplsBytes, p)
                            if (itemLen < 20 || p + 2 + itemLen > mplsBytes.size) { valid = false; break }
                            val clipId = String(mplsBytes, p + 2, 5, StandardCharsets.US_ASCII).uppercase(Locale.ROOT)
                            val inTime = readUInt32BE(mplsBytes, p + 14)
                            val outTime = readUInt32BE(mplsBytes, p + 18)
                            if (outTime <= inTime) { valid = false; break }
                            val m2tsEntry = m2tsMap[clipId]
                            if (m2tsEntry == null) { valid = false; break }
                            clips.add(BluRayPlaylist.Clip(clipId, outTime - inTime, m2tsEntry.size, m2tsEntry.extents, inTime))
                            try {
                                val specs = BluRayMplsSpecs.parseItem(mplsBytes, p, p + 2 + itemLen)
                                clipSpecs[clipId] = specs
                            } catch (error: Exception) { appendDebugLog("ISO_MPLS_SPECS", "${mpls.name}: ${error.message}") }
                            p += 2 + itemLen
                        }

                        val selected = BluRayPlaylist.playbackClips(clips)
                        val selectedSpecs = selected.mapNotNull { clipSpecs[it.id] }
                        val clipNames = selected.map { it.id }
                        val segs = selected.flatMap { it.extents }
                        val totalBytes = selected.fold(0L) { total, clip -> Math.addExact(total, clip.size) }
                        val durSec = (selected.sumOf { it.ticks } / 45000L).toInt()
                        val clipSig = clipNames.joinToString("+")
                        if (selected.size != clips.size) {
                            appendDebugLog("ISO_MPLS_FEATURE", "mpls=${mpls.name} originalClips=${clips.joinToString("+") { it.id }} originalDuration=${clips.sumOf { it.ticks } / 45000L}s selected=$clipSig duration=${durSec}s bytes=$totalBytes")
                        }
                        val isMenuLoop = clipNames.size > 3 && clipNames.toSet().size == 1
                        if (valid && !isMenuLoop && segs.isNotEmpty() && totalBytes >= 50L * 1024L * 1024L && durSec >= 180 && seenSignatures.add(clipSig)) {
                            playlists.add(ResolvedPlaylist(mpls.name, durSec, totalBytes, segs, clipSig, selected, BluRayMplsSpecs.Result(mergeBluRayStreams(selectedSpecs.flatMap { it.streams }), selectedSpecs.any { it.dolbyVision })))
                            appendDebugLog("ISO_MPLS_HIT", "mpls=${mpls.name} dur=${durSec}s bytes=$totalBytes clips=$clipSig")
                        }
                    } catch (_: Throwable) {}
                }

            }

            fun audioSample(clip: IsoFileEntry) = ioExecutor.submit<ByteArray> { metadataBytes(clip, 4 * 1024 * 1024) }
            fun inspectAudio(sample: java.util.concurrent.Future<ByteArray>, streams: List<BluRayStream>) = try {
                DiscAudio.inspectM2ts(sample.get(), streams)
            } catch (error: Exception) {
                appendDebugLog("ISO_AUDIO_PROBE", isoFailureDetails(error))
                streams
            }
            fun profile(playlist: ResolvedPlaylist): BluRayProfile {
                val sample = audioSample(m2tsMap.getValue(playlist.clips.first().id))
                val profiles = playlist.clips.chunked(4).flatMap { batch ->
                    batch.mapNotNull { clip ->
                        val info = clpiMap[clip.id] ?: return@mapNotNull null
                        ioExecutor.submit<BluRayProfile?> {
                            try {
                                BluRayClipInfo.parse(metadataBytes(info, 8 * 1024 * 1024), clip.inTicks, clip.ticks, clip.size)
                            } catch (error: Exception) {
                                appendDebugLog("ISO_CLPI_ERR", "clip=${clip.id} ${isoFailureDetails(error)}")
                                null
                            }
                        }
                    }.mapNotNull { it.get() }
                }
                val base = profiles.firstOrNull() ?: BluRayProfile(playlist.durationSec * 1_000_000L, emptyList(), emptyList())
                val streams = inspectAudio(sample,
                    mergeBluRayStreams(playlist.specs.streams.filter { it.type == 0x90 } + profiles.flatMap { it.streams } + playlist.specs.streams))
                return base.copy(durationUs = playlist.clips.sumOf { it.ticks } * 1_000_000 / 45000,
                    points = if (playlist.clips.size == 1) base.points else emptyList(),
                    audio = streams.filter { it.audio }.map { BluRayAudio(it.pid, it.type, it.language) },
                    streams = streams, discLabel = discLabel, dolbyVision = playlist.specs.dolbyVision).also {
                    appendDebugLog("ISO_CLPI_OK", "points=${it.points.size} durationUs=${it.durationUs} mediaInfo=${it.mediaInfo(playlist.totalBytes)}")
                }
            }

            if (playlists.isNotEmpty()) {
                val main = BluRayPlaylist.largest(playlists) { it.totalBytes }!!
                val label = "$discTitle [Main Movie - ${formatIsoDurationLabel(main.durationSec)}].m2ts"
                outItems.add(registerIsoStreamTarget(isoUrl, totalIsoSize, label, main.totalBytes, main.segments, port, "video/mp2t", main.durationSec, profile(main).copy(sidecars = sidecars)).put("playlistId", main.mplsName))
                appendDebugLog("ISO_MAIN_ONLY", "selected=${main.mplsName} bytes=${main.totalBytes} candidates=${playlists.size}")
                return Pair(outItems, "")
            }

            if (!selection?.playlist.isNullOrEmpty()) return Pair(emptyList(), "Saved Blu-ray playlist unavailable")
            val largeM2ts = m2tsMap.values.filter { it.size >= 100L * 1024L * 1024L }.sortedByDescending { it.size }
            if (largeM2ts.isNotEmpty()) {
                val f = largeM2ts.first()
                val sample = audioSample(f)
                val info = clpiMap[f.name.substringBeforeLast('.').uppercase(Locale.ROOT)]
                val profile = try {
                    info?.let { BluRayClipInfo.parseRaw(metadataBytes(it, 8 * 1024 * 1024), f.size) }
                } catch (error: Exception) {
                    appendDebugLog("ISO_CLPI_ERR", "clip=${f.name} ${isoFailureDetails(error)}")
                    null
                }
                val metadata = (profile ?: BluRayProfile(0, emptyList(), emptyList())).copy(discLabel = discLabel, sidecars = sidecars, streams = inspectAudio(sample, profile?.streams.orEmpty()))
                val label = "$discTitle [Main Stream - ${f.name}].m2ts"
                outItems.add(registerIsoStreamTarget(isoUrl, totalIsoSize, label, f.size, f.extents, port, "video/mp2t",
                    (metadata.durationUs / 1_000_000).toInt(), metadata).put("archiveEntryPath", f.path))
                appendDebugLog("ISO_DONE_M2TS", "Resolved ${outItems.size} raw M2TS clips in ${System.currentTimeMillis() - t0}ms")
                return Pair(outItems, "")
            }
        }

        val vobGroups = HashMap<String, ArrayList<IsoFileEntry>>()
        for (f in allFiles) {
            if (f.isDir || f.size <= 0L || f.extents.isEmpty()) continue
            val m = Regex("^VTS_(\\d{2})_([1-9])\\.VOB$").find(f.name.uppercase(Locale.ROOT))
            if (m != null) {
                vobGroups.getOrPut(m.groupValues[1]) { ArrayList() }.add(f)
            }
        }
        if (vobGroups.isNotEmpty() && selection?.playlist.isNullOrEmpty()) {
            data class DvdTitle(val titleSet: String, val totalBytes: Long, val segs: List<Pair<Long, Long>>)
            val titles = ArrayList<DvdTitle>()
            for ((ts, parts) in vobGroups) {
                if (!selection?.vobGroup.isNullOrEmpty() && ts != selection?.vobGroup) continue
                val segs = ArrayList<Pair<Long, Long>>()
                var sumBytes = 0L
                for (p in parts.sortedBy { it.name.uppercase(Locale.ROOT) }) {
                    segs.addAll(p.extents)
                    sumBytes += p.size
                }
                if (sumBytes >= 50L * 1024L * 1024L && segs.isNotEmpty()) {
                    titles.add(DvdTitle(ts, sumBytes, segs))
                }
            }
            if (titles.isNotEmpty()) {
                titles.sortedByDescending { it.totalBytes }.take(1).forEachIndexed { idx, dt ->
                    val tSet = dt.titleSet
                    val label = if (idx == 0) "$discTitle [DVD Main].vob" else "$discTitle - Title $tSet.vob"
                    val parsed = runCatching {
                        val ifo = allFiles.first { it.name.equals("VTS_${tSet}_0.IFO", true) }
                        val specs = DvdTitleInfo.parse(metadataBytes(ifo, 8 * 1024 * 1024))
                        val title = specs.main(selection?.title)
                        val ranges = DvdTitleInfo.extents(title.cells, dt.segs)
                        val movie = IsoVirtualFile(ranges, false)
                        val sample = movie.readRaw(0, minOf(movie.size, 2L * 1024 * 1024).toInt(), read)
                        val info = specs.info(title, sample, movie.size, discTitle)
                        registerIsoStreamTarget(isoUrl, totalIsoSize, label, movie.size, ranges, port, "video/mpeg",
                            title.duration.toInt(), dvdInfo = info, dvdSegments = specs.segments(title),
                            dvdSequenceHeader = DvdProxy.sequenceHeader(sample)).put("selectedTitleId", title.number)
                    }.onFailure { appendDebugLog("DVD_IFO", isoFailureDetails(it)) }.getOrNull()
                    if (parsed == null && selection?.title != null) return Pair(emptyList(), "Saved DVD title unavailable")
                    outItems.add((parsed ?: registerIsoStreamTarget(isoUrl, totalIsoSize, label, dt.totalBytes, dt.segs, port, "video/mpeg")).put("vobGroup", tSet))
                }
                appendDebugLog("ISO_DONE_DVD", "Resolved ${outItems.size} DVD VOB titles in ${System.currentTimeMillis() - t0}ms")
                return Pair(outItems, "")
            }
        }

        if (selection != null) return Pair(emptyList(), "Saved disc title unavailable")
        val directExts = listOf(".mkv", ".mp4", ".avi", ".mov", ".m4v", ".m2ts", ".ts")
        for (v in allFiles.filter {
            !it.isDir && it.size > 10L * 1024L * 1024L && it.extents.isNotEmpty() &&
                directExts.any { ext -> it.name.lowercase(Locale.ROOT).endsWith(ext) }
        }.sortedByDescending { it.size }.take(1)) {
            val lower = v.name.lowercase(Locale.ROOT)
            val mime = when {
                lower.endsWith(".mp4") || lower.endsWith(".m4v") -> "video/mp4"
                lower.endsWith(".m2ts") || lower.endsWith(".ts") -> "video/mp2t"
                else -> "video/x-matroska"
            }
            outItems.add(registerIsoStreamTarget(isoUrl, totalIsoSize, v.name, v.size, v.extents, port, mime).put("archiveEntryPath", v.path))
        }

        val errMsg = if (outItems.isEmpty()) "Found " + allFiles.size + " files in ISO but no >50MB video streams" else ""
        if (errMsg.isNotEmpty()) appendDebugLog("ISO_EMPTY", errMsg)
        return Pair(outItems, errMsg)
    }

    private fun registerIsoStreamTarget(
        isoUrl: String, sourceSize: Long,
        displayName: String,
        totalBytes: Long,
        segments: List<Pair<Long, Long>>,
        port: Int,
        mimeType: String,
        durationSec: Int = 0,
        bluRay: BluRayProfile? = null,
        dvdInfo: Map<String, Any>? = null,
        standalone: Boolean = false,
        dvdSegments: List<DvdProxy.Segment> = emptyList(),
        dvdSequenceHeader: ByteArray? = null
    ): JSONObject {
        val entryId = "ze_" + System.nanoTime() + "_" + archiveEntryCounter.getAndIncrement()
        val firstOffset = segments.firstOrNull()?.first ?: 0L
        val isBdav = displayName.endsWith(".m2ts", ignoreCase = true) && totalBytes >= 192L
        val virtualFile = IsoVirtualFile(segments, isBdav)
        require(virtualFile.rawSize == totalBytes && virtualFile.size > 0) { "Incomplete ISO stream extent map" }
        val exposedBytes = virtualFile.size
        val target = ArchiveEntryTarget(
            id = entryId,
            archiveUrl = isoUrl,
            sourceSize = sourceSize,
            standalone = standalone,
            dvdSegments = dvdSegments,
            dvdSequenceHeader = dvdSequenceHeader,
            fileName = displayName,
            archiveFormat = "ISO",
            compressionMethod = 0,
            compressedSize = totalBytes,
            uncompressedSize = exposedBytes,
            localHeaderOffset = firstOffset,
            dataStartOffset = firstOffset,
            segments = segments,
            isBdavM2ts = isBdav,
            bluRay = bluRay,
            resolvedInfo = dvdInfo
        )
        archiveEntryRegistry[entryId] = target
        val safeName = URLEncoder.encode(displayName, "UTF-8").replace("+", "%20")
        val streamUrl = "http://127.0.0.1:$port/zip/$entryId/${target.access.probeToken()}/$safeName"
        return JSONObject().apply {
            put("id", entryId)
            put("name", displayName)
            put("size", exposedBytes.toString())
            put("mimeType", mimeType)
            put("link", streamUrl)
            put("isZipEntry", true)
            put("zipCompression", "STORE")
            put("archiveFormat", "ISO")
            if (durationSec > 0) put("durationSec", durationSec)
            (dvdInfo ?: bluRay?.mediaInfo(exposedBytes))?.let { put("mediaInfo", JSONObject(it)) }
        }
    }

    private fun discInfoMap(json: JSONObject): Map<String, Any> {
        fun value(item: Any): Any = when (item) {
            is JSONObject -> discInfoMap(item)
            is JSONArray -> (0 until item.length()).map { value(item.get(it)) }
            else -> item
        }
        return json.keys().asSequence().associateWith { value(json.get(it)) }
    }

    private fun walkIso9660Dir(
        read: (Long, Long) -> ByteArray,
        totalIsoSize: Long,
        dirLba: Long,
        dirLen: Long,
        parentPath: String,
        depth: Int,
        results: MutableList<IsoFileEntry>
    ) {
        if (depth > 5) return
        val byteStart = dirLba * 2048L
        val fetchLen = dirLen.coerceIn(2048L, 262144L).toInt()
        val dirBuf = read(byteStart, minOf(totalIsoSize - 1L, byteStart + fetchLen - 1L))
        var p = 0
        while (p + 34 <= dirBuf.size) {
            val recLen = dirBuf[p].toInt() and 0xFF
            if (recLen == 0) {
                val nextSec = ((p / 2048) + 1) * 2048
                if (nextSec >= dirBuf.size) break
                p = nextSec
                continue
            }
            if (p + recLen > dirBuf.size) break
            val extentLba = readUInt32LE(dirBuf, p + 2)
            val dataLen = readUInt32LE(dirBuf, p + 10)
            val flags = dirBuf[p + 25].toInt() and 0xFF
            val nameLen = dirBuf[p + 32].toInt() and 0xFF
            if (nameLen > 0 && p + 33 + nameLen <= dirBuf.size) {
                val rawId = String(dirBuf, p + 33, nameLen, StandardCharsets.UTF_8)
                val isSpecial = nameLen == 1 && (dirBuf[p + 33].toInt() == 0 || dirBuf[p + 33].toInt() == 1)
                if (!isSpecial) {
                    val cleanName = rawId.substringBefore(';').trim()
                    val fullPath = if (parentPath.isEmpty()) cleanName else "$parentPath/$cleanName"
                    val isDir = (flags and 0x02) != 0
                    if (isDir) {
                        walkIso9660Dir(read, totalIsoSize, extentLba, dataLen, fullPath, depth + 1, results)
                    } else if (dataLen > 0L) {
                        results.add(IsoFileEntry(fullPath, cleanName, false, dataLen, listOf(Pair(extentLba * 2048L, dataLen))))
                    }
                }
            }
            p += recLen
        }
    }

    private fun parseIso9660Tree(
        read: (Long, Long) -> ByteArray,
        totalIsoSize: Long,
        volDescProbe: ByteArray?
    ): List<IsoFileEntry> {
        val pvdBuf = volDescProbe ?: read(32768L, minOf(totalIsoSize - 1L, 40959L))
        var pvdOff = -1
        var off = 0
        while (off + 2048 <= pvdBuf.size) {
            if ((pvdBuf[off].toInt() and 0xFF) == 1 &&
                String(pvdBuf, off + 1, 5, StandardCharsets.US_ASCII) == "CD001"
            ) {
                pvdOff = off
                break
            }
            off += 2048
        }
        if (pvdOff < 0) return emptyList()

        val rootRecOff = pvdOff + 156
        val rootLba = readUInt32LE(pvdBuf, rootRecOff + 2)
        val rootLen = readUInt32LE(pvdBuf, rootRecOff + 10)
        if (rootLba <= 0L || rootLen <= 0L) return emptyList()

        val results = ArrayList<IsoFileEntry>()
        walkIso9660Dir(read, totalIsoSize, rootLba, rootLen, "", 0, results)
        return results
    }

    @ReactMethod
    fun listLocalDirectory(dirPath: String?, promise: Promise) {
        ioExecutor.execute {
            try {
                @Suppress("DEPRECATION")
                val storageRoot = try {
                    android.os.Environment.getExternalStorageDirectory()?.absolutePath ?: "/storage/emulated/0"
                } catch (_: Throwable) {
                    "/storage/emulated/0"
                }

                val rawInput = (dirPath ?: "").trim()
                val basePath = if (rawInput.isEmpty() || rawInput == "~") storageRoot else rawInput
                val normalized = basePath.replace(Regex("/+"), "/").trimEnd('/').ifEmpty { "/" }
                val dirFile = java.io.File(normalized)
                val targetPath = try {
                    if (dirFile.exists()) dirFile.canonicalPath else normalized
                } catch (_: Throwable) {
                    normalized
                }

                val audioExts = setOf(
                    "mka", "ac3", "eac3", "ec3", "dts", "dtshd",
                    "thd", "truehd", "m4a", "aac", "mp3", "flac",
                    "opus", "ogg", "wav"
                )

                val folderMap = LinkedHashMap<String, java.io.File>()
                val fileEntries = ArrayList<com.facebook.react.bridge.WritableMap>()
                val seenPaths = HashSet<String>()

                val listed = try {
                    if (dirFile.exists() && dirFile.isDirectory && dirFile.canRead()) dirFile.listFiles() else null
                } catch (_: Throwable) {
                    null
                }

                if (listed != null) {
                    for (entry in listed) {
                        val name = entry.name ?: continue
                        if (name.startsWith(".") || name.equals("__MACOSX", ignoreCase = true)) continue
                        if (entry.isDirectory) {
                            folderMap[entry.absolutePath] = entry
                        } else if (entry.isFile) {
                            val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
                            if (ext in audioExts) {
                                val canonPath = try { entry.canonicalPath } catch (_: Throwable) { entry.absolutePath }
                                seenPaths.add(canonPath.lowercase(Locale.US))
                                seenPaths.add(entry.absolutePath.lowercase(Locale.US))
                                seenPaths.add("$targetPath/$name".lowercase(Locale.US))
                                val m = Arguments.createMap()
                                m.putString("name", name)
                                m.putString("path", canonPath)
                                m.putString("uri", android.net.Uri.fromFile(entry).toString())
                                m.putBoolean("isDirectory", false)
                                m.putDouble("size", entry.length().toDouble())
                                m.putString("ext", ext)
                                fileEntries.add(m)
                            }
                        }
                    }
                }

                // Fallback for Android 11+ scoped storage restrictions on shared directories
                if (targetPath == storageRoot && folderMap.isEmpty()) {
                    for (pubName in listOf("Download", "Music", "Movies", "Documents", "Audiobooks", "Podcasts")) {
                        val pubDir = java.io.File(storageRoot, pubName)
                        if (pubDir.exists() && pubDir.isDirectory) {
                            folderMap[pubDir.absolutePath] = pubDir
                        }
                    }
                }

                val resolver = reactContext.contentResolver
                val cleanPrefix = "$targetPath/"
                val relSubpath = if (targetPath.startsWith(storageRoot)) {
                    targetPath.removePrefix(storageRoot).trim('/')
                } else ""
                val urisToQuery = ArrayList<android.net.Uri>().apply {
                    add(android.provider.MediaStore.Files.getContentUri("external"))
                    add(android.provider.MediaStore.Audio.Media.EXTERNAL_CONTENT_URI)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        add(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI)
                    }
                }
                for (queryUri in urisToQuery) {
                    try {
                        @Suppress("DEPRECATION")
                        val projection = arrayOf(
                            android.provider.MediaStore.MediaColumns._ID,
                            android.provider.MediaStore.MediaColumns.DISPLAY_NAME,
                            android.provider.MediaStore.MediaColumns.SIZE,
                            android.provider.MediaStore.MediaColumns.DATA,
                            "relative_path"
                        )
                        // Query all rows in target folder without MIME-type filtering so .mka / .eac3.mp3 / .m4a match
                        resolver.query(queryUri, projection, null, null, null)?.use { cursor ->
                            val idCol = cursor.getColumnIndex(android.provider.MediaStore.MediaColumns._ID)
                            val nameCol = cursor.getColumnIndex(android.provider.MediaStore.MediaColumns.DISPLAY_NAME)
                            val sizeCol = cursor.getColumnIndex(android.provider.MediaStore.MediaColumns.SIZE)
                            @Suppress("DEPRECATION")
                            val dataCol = cursor.getColumnIndex(android.provider.MediaStore.MediaColumns.DATA)
                            val relCol = cursor.getColumnIndex("relative_path")

                            while (cursor.moveToNext()) {
                                val dataPath = if (dataCol >= 0) cursor.getString(dataCol) ?: "" else ""
                                val relPath = if (relCol >= 0) (cursor.getString(relCol) ?: "").trim('/') else ""
                                val dispName = if (nameCol >= 0) cursor.getString(nameCol) ?: "" else ""
                                val effectiveDataPath = if (dataPath.isNotEmpty()) {
                                    dataPath
                                } else if (relPath.isNotEmpty() && dispName.isNotEmpty()) {
                                    "$storageRoot/$relPath/$dispName"
                                } else {
                                    continue
                                }
                                val pathLower = effectiveDataPath.lowercase(Locale.US)
                                val prefixLower = cleanPrefix.lowercase(Locale.US)
                                if (!pathLower.startsWith(prefixLower)) {
                                    if (relSubpath.isNotEmpty() && relPath.equals(relSubpath, ignoreCase = true) && dispName.isNotEmpty()) {
                                        // Directly inside target folder via RELATIVE_PATH
                                    } else if (relSubpath.isNotEmpty() && relPath.lowercase(Locale.US).startsWith("${relSubpath.lowercase(Locale.US)}/")) {
                                        val relSubRemainder = relPath.substring(relSubpath.length + 1)
                                        val nextFolder = relSubRemainder.substringBefore('/')
                                        if (nextFolder.isNotEmpty() && !nextFolder.startsWith(".") && !nextFolder.equals("__MACOSX", ignoreCase = true)) {
                                            val subDir = java.io.File(targetPath, nextFolder)
                                            folderMap.putIfAbsent(subDir.absolutePath, subDir)
                                        }
                                        continue
                                    } else {
                                        continue
                                    }
                                } else {
                                    val relRemainder = effectiveDataPath.substring(cleanPrefix.length)
                                    val slashIdx = relRemainder.indexOf('/')
                                    if (slashIdx > 0) {
                                        val subFolderName = relRemainder.substring(0, slashIdx)
                                        if (!subFolderName.startsWith(".") && !subFolderName.equals("__MACOSX", ignoreCase = true)) {
                                            val subDir = java.io.File(targetPath, subFolderName)
                                            folderMap.putIfAbsent(subDir.absolutePath, subDir)
                                        }
                                        continue
                                    }
                                }
                                val pathLeaf = java.io.File(effectiveDataPath).name
                                val fileName = if (pathLeaf.contains('.')) pathLeaf else dispName.ifEmpty { pathLeaf }
                                val ext = fileName.substringAfterLast('.', "").lowercase(Locale.US)
                                val localFileObj = java.io.File(effectiveDataPath)
                                val canonicalKey = try {
                                    localFileObj.canonicalPath.lowercase(Locale.US)
                                } catch (_: Throwable) {
                                    effectiveDataPath.lowercase(Locale.US)
                                }
                                val nameDedupKey = "$targetPath/$fileName".lowercase(Locale.US)
                                if (ext !in audioExts || seenPaths.contains(canonicalKey) || seenPaths.contains(nameDedupKey)) continue
                                seenPaths.add(canonicalKey)
                                seenPaths.add(effectiveDataPath.lowercase(Locale.US))
                                seenPaths.add(nameDedupKey)

                                val mediaId = if (idCol >= 0) cursor.getLong(idCol) else -1L
                                val sizeBytes = if (sizeCol >= 0) cursor.getLong(sizeCol) else 0L
                                val itemUri = if (localFileObj.exists() && localFileObj.canRead()) {
                                    android.net.Uri.fromFile(localFileObj).toString()
                                } else if (mediaId >= 0L) {
                                    android.content.ContentUris.withAppendedId(queryUri, mediaId).toString()
                                } else {
                                    android.net.Uri.fromFile(localFileObj).toString()
                                }
                                val m = Arguments.createMap()
                                m.putString("name", fileName)
                                m.putString("path", effectiveDataPath)
                                m.putString("uri", itemUri)
                                m.putBoolean("isDirectory", false)
                                m.putDouble("size", sizeBytes.toDouble())
                                m.putString("ext", ext)
                                fileEntries.add(m)
                            }
                        }
                    } catch (_: Throwable) {
                    }
                }

                val entriesArr = Arguments.createArray()
                val sortedFolders = folderMap.values.sortedBy { it.name.lowercase(Locale.US) }
                for (folder in sortedFolders) {
                    val m = Arguments.createMap()
                    m.putString("name", folder.name)
                    m.putString("path", folder.absolutePath)
                    m.putBoolean("isDirectory", true)
                    m.putDouble("size", 0.0)
                    entriesArr.pushMap(m)
                }

                val sortedFiles = fileEntries.sortedBy { (it.getString("name") ?: "").lowercase(Locale.US) }
                for (fe in sortedFiles) {
                    entriesArr.pushMap(fe)
                }

                val parentObj = java.io.File(targetPath).parentFile
                val parentPath = parentObj?.absolutePath ?: storageRoot
                val result = Arguments.createMap()
                result.putString("path", targetPath)
                result.putString("parentPath", if (parentPath.length < storageRoot.length) storageRoot else parentPath)
                result.putBoolean("canGoUp", targetPath != storageRoot && targetPath != "/")
                result.putArray("entries", entriesArr)
                promise.resolve(result)
            } catch (t: Throwable) {
                promise.reject("LOCAL_DIR_ERR", t.message ?: "Unable to read directory", t)
            }
        }
    }

    @ReactMethod
    fun hasAllFilesAccess(promise: Promise) {
        try {
            val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.os.Environment.isExternalStorageManager()
            } else {
                true
            }
            promise.resolve(granted)
        } catch (_: Throwable) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun openAllFilesAccessSettings() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val uri = android.net.Uri.parse("package:${reactContext.packageName}")
                val intent = android.content.Intent(
                    android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    uri
                ).apply { addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK) }
                reactContext.startActivity(intent)
            }
        } catch (_: Throwable) {
            try {
                val fallback = android.content.Intent(
                    android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION
                ).apply { addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK) }
                reactContext.startActivity(fallback)
            } catch (_: Throwable) {}
        }
    }
}

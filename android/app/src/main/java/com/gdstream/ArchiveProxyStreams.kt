package com.gdstream

import java.io.InterruptedIOException
import java.net.URLDecoder

internal fun archiveFilenameMatches(encoded: String?, expected: String, bdavAlias: Boolean = false): Boolean = try {
    val decoded = encoded?.let { URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }
    decoded == expected || (bdavAlias && expected.endsWith(".m2ts", true) && decoded == expected.dropLast(5) + ".ts")
} catch (_: IllegalArgumentException) { false }

internal fun dvdVlcPlayer(player: String?) = player == "org.videolan.vlc" || player?.startsWith("org.videolan.vlc.") == true

internal fun isVlcUserAgent(userAgent: String?): Boolean =
    !userAgent.isNullOrBlank() && (userAgent.contains("VLC", ignoreCase = true) || userAgent.contains("LibVLC", ignoreCase = true))

// MediaExtractor and the download engine both identify as GDStream/2.0. Tag inspector
// reads separately so playback preparation can discard late probes without blocking downloads.
internal const val MEDIA_PROBE_USER_AGENT = "Mozilla/5.0 (Linux; Android 14; GDStream/2.0) MediaInfo"
private val externalPlayerAgent = Regex("""\b(?:Dalvik/|(?:Lib)?VLC\b|mpv\b|MX(?:\s*Player)?\b|Just\s*Player\b)""", RegexOption.IGNORE_CASE)

internal fun isPlaybackUserAgent(agent: String): Boolean =
    agent.equals("GDStream", true) || (!agent.contains("GDStream/2.0", true) &&
        !agent.startsWith("Mozilla/", true) && externalPlayerAgent.containsMatchIn(agent))

// Media3 seeks open a new bytes=N- read. Waiting for a write failure on
// the abandoned socket can leave the old upstream competing for seconds.
internal fun primaryArchiveRead(range: HttpByteRange, size: Long, agent: String, isoPlayback: Boolean): Boolean {
    if (agent.contains("GDStream/2.0", true)) return false
    if (isoPlayback) return range.openEnded && isPlaybackUserAgent(agent)
    if (agent.equals("GDStream", true)) return range.openEnded
    return range.start == 0L && range.end == size - 1
}

internal fun dvdPlayerNeedsAvc(player: String, platformMpeg2: () -> Boolean): Boolean = when {
    dvdVlcPlayer(player) ||
        player == "is.xyz.mpv" || player.startsWith("is.xyz.mpv.") || player == "live.mehiz.mpvkt" ||
        player == "org.xbmc.kodi" -> false
    player == "com.brouken.player" || player.startsWith("com.brouken.player.") ||
        player.contains("exoplayer", ignoreCase = true) || player.startsWith("androidx.media3.") -> true
    else -> !platformMpeg2()
}

internal fun externalDvdUrl(url: String, id: String, fileName: String, avc: Boolean = false, muxed: Boolean = false): String {
    val uri = java.net.URI(url)
    if (avc) return "${uri.scheme}://${uri.rawAuthority}/hls/$id/dvd.m3u8" + if (muxed) "?muxed=1" else ""
    return directArchiveUrl(uri, id, fileName)
}

internal fun directArchiveUrl(uri: java.net.URI, id: String, fileName: String): String {
    val name = java.net.URLEncoder.encode(fileName, "UTF-8").replace("+", "%20")
    return "${uri.scheme}://${uri.rawAuthority}/zip/$id/$name"
}

/** Rewrite only the registered Blu-ray path; retain encoded names, query and fragment verbatim. */
internal fun externalIsoTsUrl(url: String, expected: String, bdav: Boolean): String = try {
    val uri = java.net.URI(url)
    val path = uri.rawPath.orEmpty()
    if (!bdav || ArchiveProxyStreams.streamId(url) == null || !path.endsWith(".m2ts", true) ||
        !archiveFilenameMatches(path.substringAfterLast('/'), expected)) url else
        "${uri.scheme}://${uri.rawAuthority}${path.dropLast(5)}.ts" +
            (uri.rawQuery?.let { "?$it" } ?: "") + (uri.rawFragment?.let { "#$it" } ?: "")
} catch (_: Exception) { url }

/** Owns downstream sockets, including writes blocked on a player that never closes its socket. */
internal class ProxyStreamRegistry {
    private data class Active(val streamId: String, val primary: Boolean, val cancel: (String) -> Unit)
    private val lock = Any()
    private val active = LinkedHashMap<Any, Active>()
    private val stopped = LinkedHashSet<String>()
    @Volatile private var accepting = true

    fun reading(id: String) = synchronized(lock) { active.values.any { it.streamId == id } }
    fun resume() { synchronized(lock) { accepting = true } }
    fun checkActive() { if (!accepting) throw InterruptedIOException("Archive playback stopped") }

    fun resumePlayback(id: String) { synchronized(lock) { stopped.remove(id) } }

    fun register(streamId: String, primary: Boolean, cancel: (String) -> Unit): AutoCloseable =
        register(streamId, primary, false, cancel)

    fun register(streamId: String, primary: Boolean, playback: Boolean, cancel: (String) -> Unit): AutoCloseable {
        val key = Any()
        val stale = synchronized(lock) {
            checkActive()
            if (playback && streamId in stopped) throw InterruptedIOException("Archive player stopped")
            val previous = active.filterValues { primary && it.primary && it.streamId == streamId }
            previous.keys.forEach { active.remove(it) }
            active[key] = Active(streamId, primary, cancel)
            previous.values.toList()
        }
        cancel(stale, "superseded playback stream: $streamId")
        return AutoCloseable { synchronized(lock) { active.remove(key) }; Unit }
    }

    private fun cancel(streams: List<Active>, reason: String) {
        streams.forEach { stream ->
            try { stream.cancel(reason) } catch (error: Exception) {
                DebugLogger.log("ARCHIVE_CANCEL_ERR", "stream=${stream.streamId} ${isoFailureDetails(error)}")
            }
        }
    }

    fun cancelStream(streamId: String, reason: String, stopPlayback: Boolean = false) {
        val old = synchronized(lock) {
            if (stopPlayback) {
                stopped.add(streamId)
                if (stopped.size > 128) stopped.remove(stopped.first())
            }
            val matching = active.filterValues { it.streamId == streamId }
            matching.keys.forEach { active.remove(it) }
            matching.values.toList()
        }
        cancel(old, reason)
    }

    fun stopAll(reason: String) {
        val old = synchronized(lock) {
            accepting = false
            active.values.toList().also { active.clear() }
        }
        cancel(old, reason)
    }
}

internal object ArchiveProxyStreams {
    val registry = ProxyStreamRegistry()
    fun streamId(url: String): String? = try {
        val uri = java.net.URI(url)
        if (uri.host !in listOf("127.0.0.1", "localhost")) null else
            uri.rawPath.split('/').takeIf { it.size >= 3 && it[1] in listOf("zip", "hls") }?.get(2)
    } catch (_: Exception) { null }

    @Volatile private var lastPlayback: String? = null

    private var preparedEntry: String? = null
    private var preparedUrl: String? = null
    private var access: ProxyAccess? = null
    private var playerOwner: Any? = null

    class External(val generation: Long) {
        val lifetime = ArchiveBridgeLifetime()
    }
    private var serial = System.nanoTime()
    @Volatile var external: External? = null
        private set

    @Synchronized fun claimExternal(url: String): Long {
        check(url == preparedUrl && playerOwner == null)
        return External(++serial).also { external = it }.generation
    }
    @Synchronized fun transferClock(id: String, token: String): ArchiveBridgeLifetime? =
        external?.lifetime?.takeIf { preparedEntry == id && access?.authorize(token) == ProxyAccess.Kind.PLAYBACK }

    @Synchronized fun releaseExternal(generation: Long, cleanup: (String) -> Unit) {
        if (external?.generation == generation) preparedUrl?.let { stop(it, cleanup) }
    }

    // Returning from a call or system dialog is not a playback teardown.
    fun hasActivePlayback() = lastPlayback != null

    fun ownsEntry(id: String) = lastPlayback == id

    fun skipMediaProbe(url: String): Boolean =
        lastPlayback?.let { it == streamId(url) } == true

    // Preparation may lose a navigation race. Only binding the accepted view
    // can take over playback. Reserved URLs cannot serve any bytes yet.
    private val pending = LinkedHashMap<String, ProxyAccess>()
    @Synchronized fun reserve(url: String, grant: ProxyAccess): String {
        if (pending.size >= 16) pending.remove(pending.keys.first())?.unreserve()
        val source = grant.reserve(url)
        pending[source] = grant
        return source
    }

    @Synchronized fun prepare(url: String, grant: ProxyAccess? = null): String {
        registry.resume()
        val next = streamId(url)
        external = null
        val previous = lastPlayback
        access?.stop()
        access = grant
        val source = grant?.start(url) ?: url
        preparedUrl = if (next != null) source else null
        lastPlayback = next
        preparedEntry = next
        playerOwner = null
        next?.let(registry::resumePlayback)
        previous?.takeIf { it != next }?.let { registry.cancelStream(it, "playback source changed", stopPlayback = true) }
        next?.let { registry.cancelStream(it, "new playback / external handoff") }
        return source
    }
    /** A released view may have been replaced by another player for the same entry. */
    @Synchronized fun bindPlayer(url: String, cleanup: (String) -> Unit): AutoCloseable? {
        val id = streamId(url) ?: return null
        pending.remove(url)?.let { next ->
            lastPlayback?.let { release(it, cleanup) }
            registry.resume()
            preparedEntry = id
            preparedUrl = url
            access = next
            next.rebind(url)
            next.unreserve()
            registry.cancelStream(id, "new playback")
        }
        if (preparedEntry != id || preparedUrl != url) return null
        external = null
        access?.rebind(url)
        // RNV can release and recreate a view while the same title is still selected.
        lastPlayback = id
        registry.resumePlayback(id)
        val owner = Any()
        playerOwner = owner
        return AutoCloseable {
            synchronized(this) { if (playerOwner === owner) release(id, cleanup) }
        }
    }

    // A view can rebind the very same URL. A previous loader must never inherit
    // its replacement's grant, even when the archive entry and path match.
    @Synchronized fun playerLease(url: String): (() -> Boolean)? {
        val owner = playerOwner ?: return null
        if (preparedUrl != url) return null
        return { synchronized(this) { playerOwner === owner && preparedUrl == url } }
    }

    @Synchronized fun stop(url: String, cleanup: (String) -> Unit = {}) {
        val id = streamId(url) ?: return
        pending.remove(url)?.let { it.unreserve(); return }
        if (preparedUrl != url) return
        external = null
        preparedEntry = null
        preparedUrl = null
        if (lastPlayback == id) release(id, cleanup)
        access = null
    }

    private fun release(id: String, cleanup: (String) -> Unit) {
        access?.stop()
        if (id == lastPlayback) {
            lastPlayback = null
            playerOwner = null
        }
        registry.cancelStream(id, "player stopped", stopPlayback = true)
        cleanup(id)
    }
    @Synchronized fun stopAll(reason: String) {
        pending.values.forEach { it.unreserve() }
        pending.clear()
        external = null
        access?.stop()
        access = null
        preparedUrl = null
        lastPlayback = null
        preparedEntry = null
        playerOwner = null
        registry.stopAll(reason)
    }
}

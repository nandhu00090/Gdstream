package com.gdstream

import java.net.URI
import java.security.MessageDigest
import java.security.SecureRandom

/** One instance per registered byte source. Never serialize these grants.
 * A directory keeps relative HLS variants, audio, subtitles and segments authenticated. */
internal class ProxyAccess(private val clock: () -> Long = System::nanoTime) {
    companion object {
        private val random = SecureRandom()
        private const val HEX = "0123456789abcdef"
        private fun generate() = buildString {
            append("onyx_")
            for (byte in ByteArray(16).also(random::nextBytes)) {
                append(HEX[(byte.toInt() ushr 4) and 15])
                append(HEX[byte.toInt() and 15])
            }
        }

        fun path(url: String, token: String?): String {
            val uri = URI(url)
            val parts = uri.rawPath.split('/')
            require(parts.size in 4..5 && parts[1] in listOf("zip", "hls"))
            val directory = if (token == null) "" else "$token/"
            return url.substringBefore(uri.rawPath) + "/${parts[1]}/${parts[2]}/" + directory + parts.last() +
                url.substringAfter(uri.rawPath)
        }
    }

    enum class Kind { PROBE, PLAYBACK, DOWNLOAD }
    private var probe: String? = null
    private var expires = 0L
    private var playing: String? = null
    private val transfers = mutableSetOf<Download>()

    private var reservations = 0
    @Synchronized fun reserve(url: String): String {
        val pending = path(url, generate())
        reservations++
        return pending
    }
    @Synchronized fun unreserve() { reservations-- }
    @Synchronized fun inUse() = playing != null || transfers.isNotEmpty() || reservations > 0

    @Synchronized fun probeToken(): String {
        if (probe == null || clock() >= expires) {
            probe = generate()
            expires = clock() + 300_000_000_000L
        }
        return checkNotNull(probe)
    }

    @Synchronized fun start(url: String): String {
        probe = null
        playing = generate()
        return path(url, playing)
    }

    @Synchronized fun stop() {
        playing = null
        probe = null
    }

    // Only a locally bound native view can resume its still-prepared source.
    @Synchronized fun rebind(preparedUrl: String) {
        playing = URI(preparedUrl).rawPath.split('/')[3]
    }

    @Synchronized fun authorize(token: String?): Kind? {
        if (token == null || token.length != 37) return null
        val supplied = token.toByteArray()
        fun matches(expected: String?) = expected != null &&
            MessageDigest.isEqual(expected.toByteArray(), supplied)
        return when {
            matches(playing) -> Kind.PLAYBACK
            matches(probe) && clock() < expires -> Kind.PROBE
            transfers.any { matches(it.token) } -> Kind.DOWNLOAD
            else -> null
        }
    }

    // All range workers in a transfer share one lease, independent of player stop.
    class Download : AutoCloseable {
        internal var token = ""
            private set
        private var owner: ProxyAccess? = null
        @Synchronized fun sign(url: String, access: ProxyAccess): String {
            if (owner !== access) {
                close()
                token = generate()
                synchronized(access) { access.transfers.add(this) }
                owner = access
            }
            return path(url, token)
        }

        @Synchronized override fun close() {
            owner?.let { synchronized(it) { it.transfers.remove(this) } }
            owner = null
        }
    }
}

package com.gdstream

import okhttp3.Interceptor
import okhttp3.Request
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

/** Only the origin obtained from the native vault may receive the Firebase ID token. */
internal object WorkerAccess {
    @Volatile private var origin: URI? = null
    val session = PlaybackRenewal()
    val authenticated: Boolean get() = session.valid
    fun beforeRange(url: String, checkActive: () -> Unit = {}): PlaybackRenewal.Revision {
        val version = session.version
        if (isWorker(url) && !authenticated) session.awaitReplacement(version, checkActive)
        return session.version
    }

    fun trust(base: String) {
        val uri = URI(base)
        require(uri.scheme.equals("https", true) && uri.host != null && uri.rawUserInfo == null)
        origin = uri
    }

    private fun matches(scheme: String?, host: String?, port: Int, userInfo: String?): Boolean {
        val base = origin ?: return false
        return scheme.equals("https", true) && userInfo == null && base.host.equals(host, true) &&
            (if (base.port == -1) 443 else base.port) == (if (port == -1) 443 else port)
    }

    // URLConnection accepts unescaped spaces in library paths. Compare the parsed authority
    // independently of the path and query, including explicit default HTTPS ports.
    fun isWorker(url: String) = runCatching {
        val target = URL(url)
        matches(target.protocol, target.host, target.port, target.userInfo)
    }.getOrDefault(false)

    fun pushEndpoint() = origin?.resolve("/api/push/")?.toASCIIString()?.takeIf { authenticated && isWorker(it) }

    fun setToken(value: String?) = session.publish(value, Long.MAX_VALUE, if (value.isNullOrBlank()) 0 else Long.MAX_VALUE)
    internal fun bearer() = session.bearer()

    fun authorize(connection: HttpURLConnection) {
        if (isWorker(connection.url.toExternalForm())) connection.setRequestProperty("Authorization", bearer())
    }

    // React Native fetch and Media3 share OkHttp. Read the token for each network hop
    // so a refresh works on the next range request without rebuilding the playing source.
    fun authorize(request: Request): Request {
        val uri = request.url.toUri()
        return if (matches(uri.scheme, uri.host, uri.port, uri.rawUserInfo))
            request.newBuilder().header("Authorization", bearer()).build() else request
    }

    val interceptor = Interceptor { chain -> chain.proceed(authorize(chain.request())) }
}

/** A service heartbeat and concurrent range failures share one JS refresh. Never
 * wait under a monitor or on the main looper. Logout breaks every outstanding wait. */
internal class PlaybackRenewal(private val clock: () -> Long = System::currentTimeMillis) {
    @Volatile var request: (() -> Unit)? = null
    class Revision(val account: Any = Any())
    @Volatile var version = Revision()
        private set
    private var token: String? = null
    private var expiry = 0L
    private var localUntil = 0L
    private var nextAttempt = 0L
    private var pending: java.util.concurrent.CountDownLatch? = null

    val established get() = synchronized(this) { localUntil > 0 }
    val localAccess get() = synchronized(this) { clock() < localUntil }
    val valid get() = synchronized(this) { token != null && clock() < expiry }
    @Synchronized fun bearer(): String {
        if (!valid) throw IOException("Sign in to access the library")
        return "Bearer $token"
    }
    @Synchronized fun publish(value: String?, expiresAt: Long, offlineUntil: Long) {
        val fresh = value?.takeIf { it.isNotBlank() }
        if (offlineUntil == 0L) {
            version = Revision()
            nextAttempt = 0
        } else if (token != fresh) {
            version = Revision(version.account)
            if (fresh != null && expiresAt > clock() + 120_000) nextAttempt = 0
        }
        token = fresh
        expiry = expiresAt
        localUntil = offlineUntil
        pending?.countDown()
        pending = null
    }

    fun heartbeat() {
        val due = synchronized(this) { localAccess && expiry - clock() <= 120_000 }
        if (due) begin(version)
    }

    private fun begin(expected: Revision): java.util.concurrent.CountDownLatch? {
        val send: () -> Unit
        val latch = synchronized(this) {
            if (expected != version || !localAccess) return null
            if (clock() < nextAttempt) return pending
            send = request ?: return null
            nextAttempt = clock() + 15_000
            java.util.concurrent.CountDownLatch(1).also { pending = it }
        }
        runCatching { send() }.onFailure { latch.countDown() }
        return latch
    }

    fun awaitReplacement(expected: Revision, checkActive: () -> Unit = {}) {
        checkActive()
        try {
            val latch = begin(expected)
            if (latch != null) {
                // One cancelled range may leave a shared refresh without cancelling
                // the other readers. No socket or authorization lock is held here.
                val deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(12)
                while (!latch.await(100, java.util.concurrent.TimeUnit.MILLISECONDS)) {
                    checkActive()
                    if (System.nanoTime() >= deadline) break
                }
            }
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            throw java.io.InterruptedIOException("Playback renewal interrupted")
        }
        checkActive()
        synchronized(this) {
            if (expected.account !== version.account || expected === version || !valid) throw IOException("Playback authorization unavailable")
        }
    }
}

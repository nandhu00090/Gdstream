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
    @Volatile private var token: String? = null
    val authenticated: Boolean get() = token != null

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

    fun setToken(value: String?) { token = value?.takeIf { it.isNotBlank() } }
    internal fun bearer() = "Bearer " + (token ?: throw IOException("Sign in to access the library"))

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

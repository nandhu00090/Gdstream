package com.gdstream

import java.io.IOException
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.Response

/** Media3 and Fresco receive URLs only. Inject credentials at the network
 * boundary, outside media items, image cache keys and playback history. */
internal object PlexAccess : Interceptor {
    private class Session(val origin: HttpUrl, val token: String, val client: String)
    @Volatile private var active: Session? = null

    fun select(origin: String?, token: String?, client: String?) {
        active = null
        if (origin == null) return
        val url = origin.toHttpUrl()
        require(url.isHttps && url.encodedPath == "/" && url.toUri().rawUserInfo == null &&
            url.query == null && url.fragment == null && !token.isNullOrBlank() && !client.isNullOrBlank())
        active = Session(url, token, client)
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val url = request.url
        val session = active
        val media = session != null && url.isHttps && url.host == session.origin.host &&
            url.port == session.origin.port && url.toUri().rawUserInfo == null &&
            (url.encodedPath.startsWith("/library/parts/") || url.encodedPath.startsWith("/library/metadata/") ||
                url.encodedPath.startsWith("/library/streams/")) && request.header("X-Plex-Token") == null
        val api = request.header("X-Plex-Token") != null || request.header("X-Plex-Client-Identifier") != null
        if (!media && !api) return chain.proceed(request)
        if (!url.isHttps || url.toUri().rawUserInfo != null || request.header("Authorization") != null)
            throw IOException("Invalid Plex destination")
        val builder = request.newBuilder().header("Cache-Control", "no-store")
        if (media && session != null) {
            builder.header("X-Plex-Token", session.token)
                .header("X-Plex-Client-Identifier", session.client)
                .header("X-Plex-Product", "Onyx").header("X-Plex-Platform", "Android")
        }
        val response = chain.proceed(builder.build())
        // OkHttp otherwise forwards custom credentials across redirects.
        return response.newBuilder().removeHeader("Location").header("Cache-Control", "private, no-store").build()
    }
}

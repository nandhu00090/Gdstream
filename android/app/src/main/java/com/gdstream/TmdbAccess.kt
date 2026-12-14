package com.gdstream

import okhttp3.Interceptor
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Shared by RN fetch and Fresco, including URI-only prefetch. Never authorize the public CDN. */
internal class TmdbAccess(private val host: String) : Interceptor {
    private fun matchesOrigin(request: Request): Boolean {
        val url = request.url
        return url.isHttps && url.host == host && url.port == 443 && url.toUri().rawUserInfo == null
    }

    // The legacy Worker forwards Authorization to TMDB. Probe only its public
    // root, once per window across both clients, with no media URL or credentials.
    private var checkedAt: Long? = null
    private var protected = false

    @Synchronized private fun requiresAuth(chain: Interceptor.Chain): Boolean {
        val now = System.nanoTime()
        val ttl = TimeUnit.SECONDS.toNanos(if (protected) 300 else 30)
        if (checkedAt?.let { now - it < ttl } == true) return protected
        val root = chain.request().url.resolve("/") ?: throw IOException("Invalid TMDB origin")
        val probe = Request.Builder().url(root).header("Cache-Control", "no-cache").build()
        chain.withConnectTimeout(4, TimeUnit.SECONDS).withReadTimeout(4, TimeUnit.SECONDS)
            .proceed(probe).use { response ->
                protected = response.code == 401 &&
                    response.peekBody(128).string() == """{"error":"Sign in required"}"""
                checkedAt = now
            }
        return protected
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val image = request.url.encodedPath.startsWith("/t/p/")
        if (!matchesOrigin(request) || (!image && !request.url.encodedPath.startsWith("/3/"))) {
            return chain.proceed(request)
        }
        if (!WorkerAccess.authenticated) throw IOException("Sign in to access TMDB")
        val url = request.url.newBuilder()
        if (image) url.query(null)
        val builder = request.newBuilder().removeHeader("Authorization")
        if (!requiresAuth(chain)) return chain.proceed(builder.url(url.build()).build())
        // Never replay metadata across account changes. Image sources carry no
        // credentials, so use the current verified native session at send time.
        val bearer = WorkerAccess.bearer()
        if (!image && request.header("Authorization") != bearer) throw IOException("Session changed")
        val target = url.removeAllQueryParameters("api_key").build()
        return chain.proceed(builder.url(target).header("Authorization", bearer).build())
    }

    // OkHttp follows redirects below application interceptors. Strip Location at
    // the network boundary before it can replay a credentialed request.
    val redirectGuard = Interceptor { chain ->
        val response = chain.proceed(chain.request())
        if (matchesOrigin(chain.request()) && response.isRedirect)
            response.newBuilder().removeHeader("Location").build()
        else response
    }
}

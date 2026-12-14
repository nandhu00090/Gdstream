package com.gdstream

import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class TmdbAccessTest {
    private val host = "metadata.example"
    private val requests = mutableListOf<Request>()
    private val policy = TmdbAccess(host)
    private val client = OkHttpClient.Builder()
        .addInterceptor(policy)
        .addInterceptor(policy.redirectGuard)
        .addInterceptor { chain ->
            val request = chain.request()
            requests.add(request)
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
                .code(200).message("test").body("{}".toResponseBody())
                .build()
        }.build()

    private fun request(url: String, auth: Boolean = false) {
        val builder = Request.Builder().url(url)
        if (auth) builder.header("Authorization", WorkerAccess.bearer())
        client.newCall(builder.build()).execute().close()
    }

    @After fun clear() = WorkerAccess.setToken(null)

    @Test fun noProbeForMetadataAndUriOnlyFrescoWithRotatingCredentials() {
        WorkerAccess.setToken("initial")
        request("https://$host/3/movie/12?api_key=fixture&language=ta", true)
        WorkerAccess.setToken("rotated")
        request("https://$host/t/p/w500/test.jpg?v=2")
        assertEquals(2, requests.size)
        assertEquals("Bearer initial", requests.first().header("Authorization"))
        assertEquals("language=ta", requests.first().url.query)
        assertEquals("Bearer rotated", requests.last().header("Authorization"))
        assertNull(requests.last().url.query)
        WorkerAccess.setToken(null)
        assertThrows(IOException::class.java) { request("https://$host/t/p/w500/test.jpg") }
        assertEquals(2, requests.size)
    }

    @Test fun neverForwardBearerToUnrelatedOrigins() {
        WorkerAccess.setToken("initial")
        for (base in listOf("http://$host", "https://$host:444", "https://$host.other.example",
            "https://user@$host", "https://image.tmdb.org")) request("$base/t/p/w500/test.jpg")
        assertTrue(requests.all { it.header("Authorization") == null })
    }
}

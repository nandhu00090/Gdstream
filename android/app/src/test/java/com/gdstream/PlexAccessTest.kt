package com.gdstream

import okhttp3.*
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test

class PlexAccessTest {
    @Test fun directPlayIsScopedAndRevocable() {
        var sent: Request? = null
        val client = OkHttpClient.Builder().addInterceptor(PlexAccess).addInterceptor {
            sent = it.request()
            Response.Builder().request(it.request()).code(302).protocol(Protocol.HTTP_1_1)
                .message("Moved").header("Location", "https://other.invalid/")
                .body("".toResponseBody()).build()
        }.build()
        fun probe(url: String, authorized: Boolean) {
            client.newCall(Request.Builder().url(url).header("Range", "bytes=200-").build()).execute().use {
                assertEquals(if (authorized) "fixture" else null, sent!!.header("X-Plex-Token"))
                assertEquals("bytes=200-", sent!!.header("Range"))
                if (authorized) assertNull(it.header("Location"))
            }
        }
        val origin = "https://shared.invalid:32400"
        val part = "/library/parts/1/movie.mkv"
        PlexAccess.select(origin, "fixture", "client")
        try {
            probe(origin + part, true)
            probe(origin + "/library/metadata/1/thumb", true)
            probe(origin + "/library/streams/12", true)
            probe("https://shared.invalid$part", false)
            probe("https://other.invalid:32400$part", false)
            probe(origin + "/search", false)
        } finally { PlexAccess.select(null, null, null) }
        probe(origin + part, false)
    }

    @Test fun redactsPlexInDiagnostics() {
        listOf("x-PLEX-token: fixture", "?X-Plex-Token=fixture", """{"authToken":"fixture"}""",
            """{\"X-Plex-Token\":\"fixture\"}""").forEach { assertFalse(LogRedactor.redact(it).contains("fixture")) }
    }
}

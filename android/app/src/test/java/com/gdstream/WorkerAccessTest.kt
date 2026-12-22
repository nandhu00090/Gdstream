package com.gdstream

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class WorkerAccessTest {
    @Test fun sixRangesShareBackgroundRefreshAndLogoutInvalidatesWaiters() {
        var now = 1L
        val auth = PlaybackRenewal { now }
        auth.publish("before", 200_000, 400_000)
        val calls = java.util.concurrent.atomic.AtomicInteger()
        auth.request = { calls.incrementAndGet() }
        auth.heartbeat()
        assertEquals(0, calls.get())
        now = 100_000
        auth.heartbeat()
        val version = auth.version
        val pool = java.util.concurrent.Executors.newFixedThreadPool(6)
        try {
            val readers = List(6) { pool.submit<String> { auth.awaitReplacement(version); auth.bearer() } }
            auth.publish("after", 300_000, 400_000)
            readers.forEach { assertEquals("Bearer after", it.get(2, java.util.concurrent.TimeUnit.SECONDS)) }
            assertEquals(1, calls.get())
            now = 310_000
            assertTrue(auth.localAccess)
            assertThrows(IOException::class.java) { auth.bearer() }
            auth.request = { auth.publish(null, 0, 0); auth.publish("different", 500_000, 600_000) }
            val stale = auth.version
            assertThrows(IOException::class.java) { auth.awaitReplacement(stale) }
            assertThrows(IOException::class.java) { auth.awaitReplacement(stale) }
        } finally { pool.shutdownNow() }
    }

    private fun connection(url: String, status: Int = 200) = object : HttpURLConnection(URL(url)) {
        override fun getResponseCode() = status
        override fun connect() {}
        override fun disconnect() {}
        override fun usingProxy() = false
    }

    @Test fun sharedPlayerAndReactClientUseTheCurrentTokenAndPreserveFirestoreCredentials() {
        WorkerAccess.trust("https://library.example")
        val media = okhttp3.Request.Builder().url("https://library.example/movie").build()
        val firestore = okhttp3.Request.Builder().url("https://firestore.googleapis.com/users")
            .header("Authorization", "Bearer firestore").build()
        WorkerAccess.setToken("first")
        assertEquals("Bearer first", WorkerAccess.authorize(media).header("Authorization"))
        assertSame(firestore, WorkerAccess.authorize(firestore))
        WorkerAccess.setToken("next")
        assertEquals("Bearer next", WorkerAccess.authorize(media).header("Authorization"))
    }

    @After fun forget() {
        WorkerAccess.session.request = null
        WorkerAccess.setToken(null)
    }

    @Test fun worker403RenewsExactlyOnceAndReopensTheSame64BitRange() {
        val url = "https://library.example/disc.iso"
        WorkerAccess.trust(url)
        val from = 42_839_747_060L
        for (nextStatus in listOf(206, 403)) {
            WorkerAccess.setToken("before")
            val session = IsoReadSession()
            var renewals = 0
            WorkerAccess.session.request = { renewals++; WorkerAccess.setToken("after") }
            val calls = mutableListOf<Pair<Long, Long>>()
            val response = authorizedIsoRange(url, from, from + 187, session) { start, end ->
                calls += start to end
                assertEquals(if (calls.size == 1) "Bearer before" else "Bearer after", WorkerAccess.bearer())
                connection(url, if (calls.size == 1) 403 else nextStatus).also { session.track(it) }
            }
            assertEquals(nextStatus, response.responseCode)
            assertEquals(1, renewals)
            assertEquals(List(2) { from to from + 187 }, calls)
            session.disconnect(response)
        }
    }

    @Test fun cancelledIsoRangeCannotRefreshOrReopenForAReplacementPlayer() {
        val url = "https://library.example/disc.iso"
        WorkerAccess.trust(url)
        WorkerAccess.setToken("before")
        for (cancelDuringRefresh in listOf(false, true)) {
            val session = IsoReadSession()
            var calls = 0
            var renewals = 0
            WorkerAccess.session.request = { renewals++; session.cancel() }
            assertThrows(java.io.InterruptedIOException::class.java) {
                authorizedIsoRange(url, 20, 80, session) { _, _ ->
                    calls++
                    if (!cancelDuringRefresh) session.cancel()
                    connection(url, 403)
                }
            }
            assertEquals(1, calls)
            assertEquals(if (cancelDuringRefresh) 1 else 0, renewals)
        }
    }

    @Test fun aThirdPartyDenialDoesNotRenewTheLibrarySession() {
        val url = "https://library.example/disc.iso"
        WorkerAccess.trust(url)
        WorkerAccess.setToken("before")
        var calls = 0
        WorkerAccess.session.request = { calls++ }
        val response = authorizedIsoRange(url, 0, 188, IsoReadSession()) { _, _ ->
            connection("https://cdn.example/media", 403)
        }
        assertEquals(403, response.responseCode)
        assertEquals(0, calls)
    }

    @Test fun tokensAreReadPerHopAndNeverForwardedToOtherOrigins() {
        WorkerAccess.trust("https://library.example/0:/")
        WorkerAccess.setToken("first")
        val same = connection("https://LIBRARY.example:443/video")
        WorkerAccess.authorize(same)
        assertEquals("Bearer first", same.getRequestProperty("Authorization"))
        listOf("http://library.example/video", "https://library.example:444/video",
            "https://library.example.attacker.test/video", "https://user@library.example/video",
            "https://firestore.googleapis.com/users", "http://127.0.0.1:1234/zip/entry").forEach {
            val other = connection(it)
            WorkerAccess.authorize(other)
            assertNull(other.getRequestProperty("Authorization"))
        }
        WorkerAccess.setToken("rotated")
        WorkerAccess.authorize(same)
        assertEquals("Bearer rotated", same.getRequestProperty("Authorization"))
        WorkerAccess.setToken(null)
        assertThrows(IOException::class.java) { WorkerAccess.authorize(same) }
    }
}

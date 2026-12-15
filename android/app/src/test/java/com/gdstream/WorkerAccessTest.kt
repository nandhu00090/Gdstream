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

    private fun connection(url: String) = object : HttpURLConnection(URL(url)) {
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

    @After fun forget() = WorkerAccess.setToken(null)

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

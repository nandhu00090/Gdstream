package com.gdstream

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.net.URL
import java.net.UnknownHostException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream
import java.util.zip.Inflater
import java.util.zip.InflaterInputStream
import org.junit.Assert.*
import org.junit.Test

class ArchiveRangeRetryTest {
    @Test fun playerCanRevokeOwnershipWithoutWaitingForSocketClose() {
        val queue = mutableListOf<Runnable>()
        val session = IsoReadSession()
        var closed = false
        session.track(object : HttpURLConnection(URL("https://media.test/video")) {
            override fun connect() {}
            override fun usingProxy() = false
            override fun disconnect() { closed = true }
        })
        session.cancel("release") { queue.add(it) }
        assertTrue(session.isCancelled)
        assertFalse(closed)
        session.cancel("second release")
        queue.single().run()
        assertTrue(closed)
    }

    @Test fun nonzeroZipSeekCancelsThePriorUpstreamBeforeItsNextWrite() {
        val registry = ProxyStreamRegistry()
        val size = 4_000_000_000L
        fun primary(range: String, agent: String = "GDStream", iso: Boolean = false) =
            primaryArchiveRead(HttpByteRange.parse(range, size), size, agent, iso)
        val closed = mutableListOf<Long>()
        fun read(offset: Long): IsoReadSession {
            val session = IsoReadSession()
            session.track(object : HttpURLConnection(URL("https://media.test/archive")) {
                override fun connect() {}
                override fun usingProxy() = false
                override fun disconnect() { closed += offset }
            })
            registry.register("zip", primary("bytes=$offset-"), true) { session.cancel(it) }
            return session
        }
        val old = read(1672263739L)
        assertFalse(primary("bytes=42-80"))
        assertFalse(primary("bytes=0-", MEDIA_PROBE_USER_AGENT))
        assertFalse(primary("bytes=100-", "VLC"))
        assertTrue(primary("bytes=100-", "VLC", iso = true))
        registry.register("zip", primary("bytes=42-80")) {}
        registry.register("other", true) {}
        assertTrue(closed.isEmpty())
        val next = read(2515823610L)
        assertTrue(old.isCancelled)
        assertFalse(next.isCancelled)
        assertEquals(listOf(1672263739L), closed)
        registry.cancelStream("zip", "player stopped", stopPlayback = true)
        assertTrue(next.isCancelled)
        assertEquals(listOf(1672263739L, 2515823610L), closed)
    }

    @Test fun directHandoffCancelsOnlyOldMediaCallsIncludingLateRetries() {
        val client = okhttp3.OkHttpClient()
        val calls = PlaybackCalls()
        val request = okhttp3.Request.Builder().url("https://media.test/movie").build()
        val old = calls.factory("movie", client)
        val first = old.newCall(request)
        val unrelated = calls.factory("other", client).newCall(request)
        calls.cancel("movie")
        assertTrue(first.isCanceled())
        assertTrue(old.newCall(request).isCanceled())
        assertFalse(unrelated.isCanceled())
        assertFalse(calls.factory("movie", client).newCall(request).isCanceled())
    }

    private fun connection(from: Long, to: Long, size: Long, input: InputStream, knownSize: Boolean = true) =
        object : HttpURLConnection(URL("http://origin.test/archive")) {
            override fun connect() {}
            override fun disconnect() {}
            override fun usingProxy() = false
            override fun getResponseCode() = 206
            override fun getHeaderField(name: String?) = "bytes $from-$to/${if (knownSize) size.toString() else "*"}"
            override fun getInputStream() = input
        }

    @Test fun dnsRecoveryAndExhaustionBothReturnCompleteHttpResponsesOnThePlayerSocket() {
        for (recovers in listOf(true, false)) {
            val retryAt = mutableListOf<Long>()
            var elapsed = 0L
            val session = IsoReadSession()
            val pool = Executors.newSingleThreadExecutor()
            try {
                ServerSocket(0).use { server ->
                    val worker = pool.submit {
                        server.accept().use { socket ->
                            val input = socket.getInputStream().bufferedReader()
                            while (!input.readLine().isNullOrEmpty()) { }
                            serveArchiveRange(socket.getOutputStream(), HttpByteRange(7, 10, true), 40,
                                "video/mp4", session, { _, _, _ -> }) {
                                ArchiveRangeInput(107, 110, true, session, { elapsed += it }) { from, to ->
                                    retryAt += from
                                    if (!recovers || elapsed < 11_000) throw UnknownHostException("EAI_NODATA")
                                    connection(from, to, 140, "DATA".byteInputStream(), knownSize = false)
                                }
                            }
                        }
                    }
                    val response = Socket("127.0.0.1", server.localPort).use { client ->
                        client.soTimeout = 5000
                        client.getOutputStream().write("GET /zip/entry/movie.mp4 HTTP/1.1\r\nRange: bytes=7-10\r\n\r\n".toByteArray())
                        client.getInputStream().bufferedReader().readText()
                    }
                    worker.get(5, TimeUnit.SECONDS)
                    if (recovers) {
                        assertTrue(response.startsWith("HTTP/1.1 206 Partial Content\r\n"))
                        assertTrue(response.contains("Content-Range: bytes 7-10/40\r\n"))
                        assertTrue(response.endsWith("\r\n\r\nDATA"))
                    } else assertEquals("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", response)
                    assertTrue(elapsed in 12_000..15_000)
                    assertEquals(List(6) { 107L }, retryAt)
                }
            } finally { pool.shutdownNow(); session.cancel() }
        }
    }

    @Test fun partialStoreAndDeflateTransfersResumeAtTheFirstMissingPhysicalByte() {
        val media = ByteArray(180_000).also(java.util.Random(42)::nextBytes)
        val deflater = Deflater(1, true)
        val packed = try {
            ByteArrayOutputStream().apply { DeflaterOutputStream(this, deflater).use { it.write(media) } }.toByteArray()
        } finally { deflater.end() }
        for (deflated in listOf(false, true)) {
            val stored = if (deflated) packed else media
            val session = IsoReadSession()
            val ranges = mutableListOf<Long>()
            val cut = 79_111
            val start = 6_000_000_000L
            val input = ArchiveRangeInput(start, start + stored.lastIndex, true, session, {}) { from, to ->
                ranges += from
                val offset = (from - start).toInt()
                val length = if (offset == 0) cut else stored.size - offset
                connection(from, to, start + stored.size, ByteArrayInputStream(stored, offset, length))
            }
            val inflater = Inflater(true)
            try {
                val out = ByteArrayOutputStream()
                serveArchiveRange(out, HttpByteRange(0, media.lastIndex.toLong(), false), media.size.toLong(),
                    "video/x-matroska", session, { _, _, _ -> }) {
                    if (deflated) InflaterInputStream(input, inflater, 65536) else input
                }
                val reply = out.toByteArray()
                val headerEnd = reply.toString(Charsets.ISO_8859_1).indexOf("\r\n\r\n") + 4
                assertArrayEquals(media, reply.copyOfRange(headerEnd, reply.size))
                assertEquals(listOf(start, start + cut), ranges)
            } finally { inflater.end(); input.close(); session.cancel() }
        }
    }

    @Test fun aTerminalFailureAfterHeadersNeverWritesAnotherStatusIntoMedia() {
        val session = IsoReadSession()
        val out = ByteArrayOutputStream()
        serveArchiveRange(out, HttpByteRange(0, 3, false), 4, "video/mp4", session, { _, _, _ -> }) {
            ArchiveRangeInput(0, 3, true, session, {}) { from, to ->
                if (from > 0) throw SocketException("reset")
                connection(from, to, 4, "X".byteInputStream())
            }
        }
        assertTrue(out.toString("US-ASCII").endsWith("\r\n\r\nX"))
        session.cancel()
    }
}

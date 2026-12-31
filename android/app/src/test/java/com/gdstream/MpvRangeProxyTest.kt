package com.gdstream

import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.*
import org.junit.Test

class MpvRangeProxyTest {
    private val client = OkHttpClient.Builder().readTimeout(3, TimeUnit.SECONDS).build()
    private fun get(url: String, range: String) = client.newCall(
        Request.Builder().url(url).header("Range", range).build()).execute()

    @Test fun wrapReplayAndRelease() {
        val window = MpvWindow(8)
        val start = 5_000_000_000L
        window.append(start, ByteArray(7) { it.toByte() }, 7)
        window.append(start + 7, byteArrayOf(7, 8, 9), 3)
        assertFalse(window.contains(start + 1))
        val block = ByteArray(8)
        assertEquals(6, window.read(start + 2, block, 8))
        assertArrayEquals(byteArrayOf(2, 3, 4, 5, 6, 7), block.take(6).toByteArray())
        assertEquals(2, window.read(start + 8, block, 8))
        assertArrayEquals(byteArrayOf(8, 9), block.take(2).toByteArray())
        window.append(3, block, 1)
        assertFalse(window.contains(start + 9))
        window.clear()
        window.append(12, block, 1)
        assertFalse(window.contains(12))
    }

    private fun Socket.requestRange(): String = getInputStream().bufferedReader().run {
        generateSequence { readLine() }.takeWhile { it.isNotEmpty() }.toList()
            .single { it.startsWith("Range: ", true) }.substringAfter(": ")
    }

    @Test fun deferredCuesAndOverlappingSwitchReuseTheBlockedMediaConnection() {
        val ranges = CopyOnWriteArrayList<String>()
        val resume = CountDownLatch(1)
        val data = ByteArray(16384) { (it % 251).toByte() }
        ServerSocket(0, 4, InetAddress.getByName("127.0.0.1")).use { server ->
            val upstream = thread(isDaemon = true) {
                server.accept().use { media ->
                    ranges.add(media.requestRange())
                    val out = media.getOutputStream()
                    out.write(("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 0-3999999/4000000\r\n" +
                        "Content-Length: 4000000\r\n\r\n").toByteArray())
                    out.write(data, 0, 8192)
                    server.accept().use { cues ->
                        ranges.add(cues.requestRange())
                        cues.getOutputStream().write(("HTTP/1.1 206 Partial Content\r\n" +
                            "Content-Range: bytes 3999996-3999999/4000000\r\nContent-Length: 4\r\n\r\ncues").toByteArray())
                    }
                    resume.await(5, TimeUnit.SECONDS)
                    out.write(data, 8192, 8192)
                }
            }
            val proxy = MpvRangeProxy("http://127.0.0.1:" + server.localPort + "/movie") {}
            proxy.use {
                get(it.url, "bytes=0-").use { first ->
                    assertEquals(206, first.code)
                    assertArrayEquals(data.copyOf(8192), first.body!!.source().readByteArray(8192))
                    get(it.url, "bytes=3999996-").use { cues -> assertEquals("cues", cues.body!!.string()) }
                    get(it.url, "bytes=100-399").use { replay ->
                        assertEquals("bytes 100-399/4000000", replay.header("Content-Range"))
                        assertArrayEquals(data.copyOfRange(100, 400), replay.body!!.bytes())
                    }
                    resume.countDown()
                    get(it.url, "bytes=8000-9999").use { joined ->
                        assertArrayEquals(data.copyOfRange(8000, 10000), joined.body!!.bytes())
                    }
                    get(it.url, "bytes=4000000-").use { invalid -> assertEquals(416, invalid.code) }
                }
                assertEquals("range-hits=2 upstream-opens=2", it.stats)
            }
            upstream.join(3000)
            assertFalse(upstream.isAlive)
            assertEquals(listOf("bytes=0-", "bytes=3999996-"), ranges)
            assertTrue(runCatching { get(proxy.url, "bytes=0-").close() }.isFailure)
        }
    }

    @Test fun retryableStatusIsPreservedAndIncorrectOffsetsCannotPoisonReplay() {
        val warnings = CopyOnWriteArrayList<String>()
        ServerSocket(0, 4, InetAddress.getByName("127.0.0.1")).use { server ->
            val upstream = thread(isDaemon = true) {
                for (response in listOf(
                    "429 Too Many Requests\r\nContent-Length: 0\r\n\r\n",
                    "206 Partial Content\r\nContent-Range: bytes 0-3/100\r\nContent-Length: 4\r\n\r\nbad!",
                    "206 Partial Content\r\nContent-Range: bytes 2-5/100\r\nContent-Length: 4\r\n\r\ngood"
                )) server.accept().use {
                    assertEquals("bytes=2-5", it.requestRange())
                    it.getOutputStream().write(("HTTP/1.1 " + response.replace("\r\n\r\n", "\r\nConnection: close\r\n\r\n")).toByteArray())
                }
            }
            MpvRangeProxy("http://127.0.0.1:" + server.localPort + "/movie") { warnings.add(it) }.use { proxy ->
                for (code in listOf(429, 502, 206, 206)) get(proxy.url, "bytes=2-5").use {
                    assertEquals(code, it.code)
                    if (code == 206) assertEquals("good", it.body!!.string())
                }
                assertEquals("range-hits=1 upstream-opens=3", proxy.stats)
                assertTrue(warnings.contains("upstream HTTP 429"))
            }
            upstream.join(3000)
        }
    }

    @Test fun errorLinesAreBoundedAndNeverContainHeadersOrUrls() {
        val log = MpvDiagnostics()
        repeat(6) { log.warning("ffmpeg/warn http: HTTP error 50$it https://private.example/test?token=secret") }
        log.warning("stream/error Failed to open Authorization: Bearer secret")
        log.warning("http/warn Will reconnect at 938741 in 0 second(s), error=I/O error.")
        val result = log.summary()
        assertEquals(5, result.split(" | ").size)
        assertTrue(result.contains("ffmpeg/warn HTTP error 503"))
        assertTrue(result.contains("stream/error Failed to open"))
        assertTrue(result.contains("Will reconnect at 938741"))
        assertFalse(result.contains("500") || result.contains("secret") || result.contains("private"))
    }
}

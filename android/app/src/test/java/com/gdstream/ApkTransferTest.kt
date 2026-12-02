package com.gdstream

import java.net.ServerSocket
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test

class ApkTransferTest {
    @Test fun redirectedRangesWriteExactOffsetsConcurrently() = exercise(true, false)
    @Test fun missingRangeHeadersUseOneFullStream() = exercise(false, false)
    @Test fun truncatedResponseIsRejectedEvenAfterPreallocation() = exercise(false, true)

    private fun exercise(ranged: Boolean, truncated: Boolean) {
        val server = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        val pool = Executors.newCachedThreadPool()
        val bytes = ByteArray(800013) { (it % 251).toByte() }
        val arrivals = CountDownLatch(4)
        val requests = ConcurrentLinkedQueue<String>()
        pool.submit {
            while (!server.isClosed) {
                val peer = server.accept()
                pool.submit {
                    peer.use { socket ->
                        val reader = socket.getInputStream().bufferedReader()
                        val path = reader.readLine().split(' ')[1]
                        val headers = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
                        val out = socket.getOutputStream()
                        fun reply(status: String, extra: String, n: Int) {
                            out.write("HTTP/1.1 $status\r\n${extra}Content-Length: $n\r\nConnection: close\r\n\r\n".toByteArray())
                        }
                        if (path == "/release") {
                            reply("302 Found", "Location: /asset\r\n", 0)
                            return@use
                        }
                        val range = headers.firstOrNull { it.startsWith("Range:", true) }?.substringAfter(':')?.trim()
                        requests.add(range ?: "full")
                        if (range == null) {
                            val n = bytes.size - if (truncated) 1 else 0
                            reply("200 OK", "", n)
                            out.write(bytes, 0, n)
                        } else {
                            val (first, last) = range.removePrefix("bytes=").split('-').map(String::toInt)
                            if (last != 0) {
                                arrivals.countDown()
                                if (!arrivals.await(5, TimeUnit.SECONDS)) { reply("503 Busy", "", 0); return@use }
                            }
                            val ranges = if (ranged) "Accept-Ranges: bytes\r\n" else ""
                            reply("206 Partial Content", "${ranges}Content-Range: bytes $first-$last/${bytes.size}\r\n", last-first+1)
                            out.write(bytes, first, last-first+1)
                        }
                    }
                }
            }
        }
        val file = File.createTempFile("onyx-test", ".apk")
        try {
            val release = UpdateRelease("1.9.1", "", "http://127.0.0.1:${server.localPort}/release", bytes.size.toLong(), "")
            fun fetch() = ApkTransfer().download(release, file, { true }, {})
            if (truncated) assertThrows(IOException::class.java) { fetch() }
            else { fetch(); assertArrayEquals(bytes, file.readBytes()) }
            assertEquals(if (ranged) 5 else 2, requests.size)
            if (!ranged) assertTrue("full" in requests)
        } finally { server.close(); pool.shutdownNow(); file.delete() }
    }
}

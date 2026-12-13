package com.gdstream

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.ServerSocket
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import okhttp3.Protocol
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test

class IsoUpstreamTest {
    private val start = 42000000000L
    private open class Connection(val status: Int, val range: String?, val body: ByteArray) : HttpURLConnection(URL("http://origin/download.aspx?token=secret")) {
        var closed = false
        override fun connect() {}
        override fun usingProxy() = false
        override fun disconnect() { closed = true }
        override fun getResponseCode() = status
        override fun getHeaderField(name: String): String? = if (name == "Content-Range") range else null
        override fun getInputStream(): InputStream = ByteArrayInputStream(body)
    }

    @Test fun retriesResetAndTimeoutWithBackoffAndExact64BitOffsets() {
        val failures = ArrayList<IsoRangeException>()
        val pauses = ArrayList<Long>()
        var attempts = 0
        val data = IsoRangeReader.readFully("http://origin/download.aspx?token=secret", start, start + 3, open = { from, to ->
            assertEquals(start, from); assertEquals(start + 3, to)
            attempts++
            object : Connection(206, "bytes $from-$to/50000000000", byteArrayOf(1, 2, 3, 4)) {
                override fun getInputStream(): InputStream = when (attempts) {
                    1 -> throw SocketException("Connection reset")
                    2 -> throw java.io.EOFException("Truncated range")
                    3, 4 -> throw SocketTimeoutException("Read timed out")
                    else -> super.getInputStream()
                }
            }
        }, onFailure = { failures.add(it) }, pause = { pauses.add(it) })
        assertArrayEquals(byteArrayOf(1, 2, 3, 4), data)
        assertEquals(4, pauses.size)
        for ((delay, base) in pauses.zip(listOf(500L, 1200L, 2300L, 3500L))) {
            assertTrue(delay in base..(base + base / 4))
        }
        assertEquals(listOf(206, 206, 206, 206), failures.map { it.status })
        assertTrue(isoFailureDetails(failures[0]).contains("java.net.SocketException: Connection reset"))
        assertFalse(isoFailureDetails(failures[0]).contains("token=secret"))
    }

    @Test fun tenSecondMobileHandoverRetriesTheSameRangeUntil206() {
        val rangeStart = 10_848_465_552L
        for (dns in listOf(true, false)) {
            var elapsedMs = 0L
            val data = IsoRangeReader.readFully("http://origin/disc.iso", rangeStart, rangeStart + 3,
                open = { from, to ->
                    assertEquals(rangeStart, from)
                    assertEquals(rangeStart + 3, to)
                    if (elapsedMs < 10_000) {
                        val error = if (dns) java.net.UnknownHostException("EAI_NODATA")
                            else SocketException("Software caused connection abort")
                        throw RangeConnectionException(null, "http://origin/disc.iso", error)
                    }
                    Connection(206, "bytes $from-$to/50000000000", byteArrayOf(1, 2, 3, 4))
                }, pause = { elapsedMs += it })
            assertArrayEquals(byteArrayOf(1, 2, 3, 4), data)
            assertTrue("retry window $elapsedMs", elapsedMs in 12_000L..15_000L)
        }
    }

    @Test fun persistentDnsFailureSurfacesAndCancelledBackoffNeverReopens() {
        for (cancel in listOf(false, true)) {
            val session = IsoReadSession()
            var elapsedMs = 0L
            var opens = 0
            try {
                IsoRangeReader.readFully("http://origin/disc.iso", start, start + 3, open = { _, _ ->
                    opens++
                    throw java.net.UnknownHostException("EAI_AGAIN")
                }, session = session, pause = {
                    elapsedMs += it
                    if (cancel) session.cancel()
                })
                fail("Expected failure")
            } catch (e: IOException) {
                if (cancel) {
                    assertTrue(e is java.io.InterruptedIOException)
                    assertEquals(1, opens)
                } else {
                    assertTrue(e is IsoRangeException && e.cause is java.net.UnknownHostException)
                    assertEquals(6, opens)
                    assertTrue(elapsedMs in 12_000L..15_000L)
                }
            }
        }
    }

    @Test fun partial206BodyTimesOutAndRetriesOnAnotherSocket() {
        val pool = Executors.newSingleThreadExecutor()
        ServerSocket(0).use { server ->
            val job = pool.submit {
                fun reply(body: String) = "HTTP/1.1 206 Partial Content\r\nContent-Length: 4\r\n" +
                    "Content-Range: bytes 0-3/4\r\nConnection: close\r\n\r\n$body"
                fun accept() = server.accept().also { socket ->
                    val headers = socket.getInputStream().bufferedReader()
                    while (!headers.readLine().isNullOrEmpty()) { }
                }
                accept().use { first ->
                    first.getOutputStream().write(reply("XX").toByteArray())
                    // Keep the first response open while the client reconnects.
                    accept().use { it.getOutputStream().write(reply("DATA").toByteArray()) }
                }
            }
            val url = "http://127.0.0.1:${server.localPort}/disc.iso"
            val connections = RangeConnections({ emptyMap() })
            val session = IsoReadSession()
            val failures = ArrayList<IsoRangeException>()
            try {
                val data = IsoRangeReader.readFully(url, 0, 3, open = { from, to ->
                    connections.openIsoRange(url, from, to, session)
                }, onFailure = { failures.add(it) }, pause = {}, session = session)
                assertEquals("DATA", data.toString(Charsets.US_ASCII))
                assertTrue(failures.single().cause is SocketTimeoutException)
                assertEquals(206, failures.single().status)
                job.get(1, TimeUnit.SECONDS)
            } finally { session.cancel(); pool.shutdownNow() }
        }
    }

    @Test fun coalescedRangeRecoversAfter404Then429Then503WithoutReopeningForEachReader() {
        val cache = IsoChunkCache()
        val waiting = CountDownLatch(1)
        val release = CountDownLatch(1)
        val pool = Executors.newFixedThreadPool(2)
        val attempts = AtomicInteger()
        val pauses = mutableListOf<Long>()
        val end = start + 3
        fun fetch(first: Long, last: Long, owner: IsoReadSession) = IsoRangeReader.readFully(
            "https://worker/disc.iso", first, last, open = { a, b ->
                assertEquals(start, a)
                assertEquals(end, b)
                when (val status = listOf(404, 429, 503, 206)[attempts.getAndIncrement()]) {
                    206 -> Connection(status, "bytes $a-$b/90000000000", byteArrayOf(1, 2, 3, 4))
                    else -> Connection(status, null, ByteArray(0))
                }
            }, pause = { pauses += it; waiting.countDown(); assertTrue(release.await(3, TimeUnit.SECONDS)) },
            session = owner)
        try {
            val probe = pool.submit<ByteArray> { cache.readProbe(start, end, IsoReadSession(), ::fetch) }
            assertTrue(waiting.await(2, TimeUnit.SECONDS))
            val player = pool.submit<ByteArray> { cache.read(start, end, start, end, IsoReadSession(), fetch = ::fetch) }
            release.countDown()
            assertArrayEquals(byteArrayOf(1, 2, 3, 4), probe.get(3, TimeUnit.SECONDS))
            assertArrayEquals(probe.get(), player.get(3, TimeUnit.SECONDS))
            assertEquals(400L, pauses.first())
            assertTrue(pauses[1] in 900L..1125L)
            assertTrue(pauses[2] in 1800L..2250L)
            assertEquals(4, attempts.get())
        } finally { release.countDown(); cache.clear(); pool.shutdownNow() }
    }

    @Test fun seekDeliversPrefixBeforeOriginFinishesAndRetriesOnlyTheMissingSuffix() {
        val cache = IsoChunkCache()
        val session = IsoReadSession()
        val pool = Executors.newCachedThreadPool()
        val release = CountDownLatch(1)
        val delivered = CountDownLatch(1)
        val positions = java.util.concurrent.CopyOnWriteArrayList<Long>()
        // Seek late in a physical block. The first GET starts at the block boundary.
        val size = 16_384L
        val target = 12_288L
        val body = ByteArray(size.toInt()) { (it % 251).toByte() }
        val output = ByteArrayOutputStream()
        try {
            val stream = pool.submit<Boolean> {
                IsoVirtualFile(listOf(0L to size), false).serve("GET", "bytes=$target-", "video/mp2t",
                    output, pool, session, maxReadBytes = 256, pipelineDepth = 1,
                    onStreamStart = { delivered.countDown() }) { pos, count ->
                    cache.read(pos, pos + count - 1, 0, size - 1, session) { from, to, owner ->
                        IsoRangeReader.readFully("http://origin/download.aspx", from, to, open = { a, b ->
                            positions.add(a)
                            object : Connection(206, "bytes $a-$b/$size", body.copyOfRange(a.toInt(), body.size)) {
                                override fun getInputStream(): InputStream {
                                    if (a != 0L) return super.getInputStream()
                                    return object : ByteArrayInputStream(body, 0, target.toInt() + 256) {
                                        override fun read(dst: ByteArray, off: Int, len: Int): Int {
                                            if (available() > 0) return super.read(dst, off, len)
                                            check(release.await(5, TimeUnit.SECONDS))
                                            throw SocketException("reset after prefix")
                                        }
                                    }
                                }
                            }
                        }, pause = {}, session = owner)
                    }
                }
            }
            assertTrue(delivered.await(3, TimeUnit.SECONDS))
            assertFalse(stream.isDone)
            assertEquals(0, cache.cachedBytes())
            release.countDown()
            assertTrue(stream.get(5, TimeUnit.SECONDS))
            assertEquals(listOf(0L, target + 256), positions)
            assertArrayEquals(body.copyOfRange(target.toInt(), body.size),
                output.toByteArray().takeLast(body.size - target.toInt()).toByteArray())
        } finally { release.countDown(); session.cancel(); cache.clear(); pool.shutdownNow() }
    }

    @Test fun explicitDiscSeekReplacesBlockedReadAheadWithFiveEightMiBDestinationRanges() {
        val block = IsoChunkCache.DISC_BLOCK_BYTES.toLong()
        val size = 12 * block
        val cache = IsoChunkCache()
        val client = IsoReadSession()
        val abandoned = CountDownLatch(2)
        val entered = CountDownLatch(2)
        val active = CountDownLatch(5)
        val finish = CountDownLatch(1)
        fun fetch(from: Long, to: Long, owner: IsoReadSession): ByteArray {
            return IsoRangeReader.readFully("https://origin/disc.iso", from, to, session = owner, playbackWindow = true, open = { a, b ->
                object : Connection(206, "bytes $a-$b/$size", ByteArray(0)) {
                    private val closedSocket = CountDownLatch(1)
                    override fun disconnect() {
                        if (closedSocket.count != 0L && a < 2 * block) abandoned.countDown()
                        closedSocket.countDown()
                    }
                    override fun getInputStream(): InputStream {
                        if (a < 2 * block) {
                            entered.countDown()
                            closedSocket.await(5, TimeUnit.SECONDS)
                            throw SocketException("old read abandoned")
                        }
                        active.countDown()
                        check(finish.await(5, TimeUnit.SECONDS))
                        return ByteArrayInputStream(ByteArray((b - a + 1).toInt()))
                    }
                }.also { owner.track(it, IsoHostPolicy.slots) }
            })
        }
        try {
            cache.prefetch(listOf(0L until 2L * IsoChunkCache.BLOCK_BYTES), size, client, fetch = ::fetch)
            assertTrue(entered.await(3, TimeUnit.SECONDS))
            // A nearby seek must retire the old window even below the automatic distance threshold.
            val file = IsoVirtualFile(listOf(2 * block to size - 2 * block), true)
            val flights = cache.prefetchPlayback(file, 2 * block + 188, size, client, seek = true, fetch = ::fetch)
            assertEquals(5, flights.size)
            assertTrue(abandoned.await(2, TimeUnit.SECONDS))
            assertTrue(active.await(2, TimeUnit.SECONDS))
            finish.countDown()
            flights.forEach { assertEquals(block, it.get(3, TimeUnit.SECONDS).toLong()) }
        } finally { finish.countDown(); client.cancel(); cache.clear() }
    }

    @Test fun sharePointLimitsActiveRangesUntilTheirConnectionsClose() {
        val pool = Executors.newFixedThreadPool(7)
        val firstSix = CountDownLatch(6)
        val seventh = CountDownLatch(1)
        val release = CountDownLatch(1)
        val count = AtomicInteger()
        val sessions = List(7) { IsoReadSession() }
        val connections = RangeConnections({ emptyMap() }, configure = {
            if (count.incrementAndGet() <= 6) firstSix.countDown() else seventh.countDown()
            release.await(5, TimeUnit.SECONDS)
            throw java.io.IOException("test finished")
        })
        try {
            val jobs = sessions.map { session -> pool.submit {
                assertThrows(RangeConnectionException::class.java) {
                    connections.openIsoRange("http://localhost/download.aspx", 0, 3, session)
                }
            } }
            assertTrue(firstSix.await(3, TimeUnit.SECONDS))
            assertFalse(seventh.await(150, TimeUnit.MILLISECONDS))
            release.countDown()
            jobs.forEach { it.get(2, TimeUnit.SECONDS) }
            assertEquals(0L, seventh.count)
            assertTrue(IsoHostPolicy.throttled("https://tenant.sharepoint.com/sites/movie"))
        } finally { release.countDown(); sessions.forEach { it.cancel() }; pool.shutdownNow() }
    }

    @Test fun capped206ResponsesContinueAtNextByteAndPermanentFailuresStop() {
        val positions = ArrayList<Long>()
        val result = IsoRangeReader.readFully("http://origin/download.aspx", start, start + 7, open = { from, _ ->
            positions.add(from)
            Connection(206, "bytes $from-${from + 1}/50000000000", byteArrayOf((from - start).toByte(), (from - start + 1).toByte()))
        })
        assertEquals(listOf(start, start + 2, start + 4, start + 6), positions)
        assertArrayEquals(ByteArray(8) { it.toByte() }, result)
        for (status in listOf(200, 403, 404, 410, 416, 429, 500, 502, 503, 504)) {
            var attempts = 0
            val failures = ArrayList<IsoRangeException>()
            assertThrows(IsoRangeException::class.java) {
                IsoRangeReader.readFully("http://origin/download.aspx", start, start + 3,
                    open = { _, _ -> attempts++; Connection(status, null, ByteArray(0)) },
                    onFailure = { failures.add(it) }, pause = {})
            }
            assertEquals(when (status) { 429, 500, 502, 503, 504 -> 5; 404 -> 4; else -> 1 }, attempts)
            assertTrue(failures.all { it.status == status && it.start == start })
        }
    }

    @Test fun expiredDownloadRestartsAtOriginOnceWithTheSameRangeAndNoBackoff() {
        for (expired in listOf(403, 410)) for (recovers in listOf(true, false)) {
            val requests = mutableListOf<String>()
            val server = ServerSocket(0)
            server.soTimeout = 3000
            val pool = Executors.newSingleThreadExecutor()
            val job = pool.submit {
                repeat(4) { index ->
                    server.accept().use { socket ->
                        val reader = socket.getInputStream().bufferedReader()
                        val path = reader.readLine().split(' ')[1]
                        val headers = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
                        requests += "$path ${headers.single { it.startsWith("Range:", true) }.substringAfter(':').trim()}"
                        val reply = when (index) {
                            0, 2 -> "302 Found\r\nLocation: /download.aspx?v=${index + 1}\r\nContent-Length: 0\r\n\r\n"
                            3 -> if (recovers) "206 Partial Content\r\nContent-Range: bytes 3-3/4\r\nContent-Length: 1\r\n\r\n*"
                                 else "$expired Expired\r\nContent-Length: 0\r\n\r\n"
                            else -> "$expired Expired\r\nContent-Length: 0\r\n\r\n"
                        }
                        socket.getOutputStream().write("HTTP/1.1 $reply".toByteArray())
                    }
                }
            }
            val session = IsoReadSession()
            try {
                val connections = RangeConnections({ emptyMap() })
                val url = "http://127.0.0.1:${server.localPort}/movie"
                fun fetch() = IsoRangeReader.readFully(url, 3, 3,
                    open = { a, b -> connections.openIsoRange(url, a, b, session) },
                    pause = { error("Expired link entered backoff") }, session = session)
                if (recovers) assertArrayEquals(byteArrayOf(42), fetch())
                else assertEquals(expired, assertThrows(IsoRangeException::class.java) { fetch() }.status)
                job.get(3, TimeUnit.SECONDS)
                assertEquals(listOf("/movie", "/download.aspx?v=1", "/movie", "/download.aspx?v=3")
                    .map { "$it bytes=3-3" }, requests)
            } finally { session.cancel(); server.close(); pool.shutdownNow() }
        }
    }

    @Test fun parallelProbesNeverExceedTwoUpstreamReads() {
        val pool = Executors.newFixedThreadPool(10)
        val entered = CountDownLatch(2)
        val release = CountDownLatch(1)
        val active = AtomicInteger()
        val peak = AtomicInteger()
        try {
            val jobs = (0 until 10).map { index ->
                pool.submit<ByteArray> {
                    val offset = 89_000_000_000L + index * 4
                    IsoRangeReader.readFully("http://origin/download.aspx", offset, offset + 3, open = { from, to ->
                        val count = active.incrementAndGet()
                        peak.updateAndGet { maxOf(it, count) }
                        entered.countDown()
                        assertTrue(release.await(5, TimeUnit.SECONDS))
                        object : Connection(206, "bytes $from-$to/90000000000", ByteArray(4)) {
                            override fun disconnect() {
                                if (!closed) active.decrementAndGet()
                                super.disconnect()
                            }
                        }
                    })
                }
            }
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            assertEquals(2, peak.get())
            release.countDown()
            jobs.forEach { assertEquals(4, it.get(5, TimeUnit.SECONDS).size) }
            assertEquals(2, peak.get()); assertEquals(0, active.get())
        } finally { release.countDown(); pool.shutdownNow() }
    }

    @Test fun consumed206ResponsesReuseTheSameSocketAcrossSessions() {
        val pool = Executors.newSingleThreadExecutor()
        ServerSocket(0).use { server ->
            server.soTimeout = 5000
            val job = pool.submit {
                server.accept().use { socket ->
                    socket.soTimeout = 5000
                    val reader = socket.getInputStream().bufferedReader()
                    for (index in 0..1) {
                        val request = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
                        assertTrue(request.any { it.equals("Range: bytes=$index-$index", true) })
                        val reply = "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes $index-$index/2\r\n" +
                            "Content-Length: 1\r\n\r\n$index"
                        socket.getOutputStream().write(reply.toByteArray())
                    }
                }
            }
            val connections = RangeConnections({ emptyMap() })
            val url = "http://127.0.0.1:${server.localPort}/disc.iso"
            try {
                for (index in 0L..1L) {
                    val session = IsoReadSession()
                    try {
                        val data = IsoRangeReader.readFully(url, index, index, session = session, open = { a, b ->
                            connections.openIsoRange(url, a, b, session)
                        }, pause = { error("Expected one pooled connection") })
                        assertEquals(index.toString(), data.toString(Charsets.US_ASCII))
                    } finally { session.cancel() }
                }
                job.get(5, TimeUnit.SECONDS)
            } finally { pool.shutdownNow() }
        }
    }

    @Test fun pooledClientKeepsExtendedTrustAndScopesFreshCredentialsOnRedirect() {
        val platform = javax.net.ssl.TrustManagerFactory.getInstance(javax.net.ssl.TrustManagerFactory.getDefaultAlgorithm())
            .apply { init(null as java.security.KeyStore?) }.trustManagers.filterIsInstance<javax.net.ssl.X509TrustManager>().first()
        val trust = OnyxTrustManager(platform, null) { _, _, _ -> error("Unexpected fallback") }
        val tls = javax.net.ssl.SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
        val seen = mutableListOf<okhttp3.Request>()
        var builds = 0
        val source = "https://library.example/disc.iso"
        WorkerAccess.trust(source)
        val connections = RangeConnections({ mapOf("X-GD-Shield" to "test") }, WorkerAccess::authorize,
            configureIsoClient = {
                builds++
                sslSocketFactory(tls.socketFactory, trust)
                val configured = build()
                assertSame(trust, configured.x509TrustManager)
                assertEquals(listOf(Protocol.HTTP_2, Protocol.HTTP_1_1), configured.protocols)
                addInterceptor { chain ->
                    val request = chain.request()
                    seen.add(request)
                    val reply = okhttp3.Response.Builder().request(request).protocol(Protocol.HTTP_2).message("fixture")
                    if (request.url.host == "library.example") {
                        reply.code(302).header("Location", "https://cdn.example/disc?sig=test").body("".toResponseBody())
                    } else {
                        reply.code(206).header("Content-Range", "bytes 0-0/100").body("X".toResponseBody())
                    }
                    reply.build()
                }
            })
        try {
            for (token in listOf("first", "second")) {
                WorkerAccess.setToken(token)
                val session = IsoReadSession()
                try {
                    val bytes = IsoRangeReader.readFully(source, 0, 0, session = session, open = { a, b ->
                        connections.openIsoRange(source, a, b, session)
                    })
                    assertEquals("X", bytes.toString(Charsets.US_ASCII))
                } finally { session.cancel() }
            }
            assertEquals(1, builds)
            assertEquals(listOf("Bearer first", null, "Bearer second", null), seen.map { it.header("Authorization") })
            assertEquals(listOf("test", null, "test", null), seen.map { it.header("X-GD-Shield") })
            assertTrue(seen.all { it.header("Range") == "bytes=0-0" && it.header("Connection") == null })
        } finally { WorkerAccess.setToken(null) }
    }

    @Test fun signedRedirectsPreserveQueryRangeUserAgentAndSessionCookiesOnReopen() {
        val pool = Executors.newSingleThreadExecutor()
        ServerSocket(0).use { server ->
            server.soTimeout = 5000
            val requests = ArrayList<String>()
            val job = pool.submit {
                repeat(4) { index ->
                    server.accept().use { socket ->
                        val reader = socket.getInputStream().bufferedReader()
                        val lines = ArrayList<String>()
                        while (true) { val line = reader.readLine() ?: break; if (line.isEmpty()) break; lines.add(line) }
                        requests.add(lines.joinToString("\n"))
                        val reply = if (index % 2 == 0) {
                            "HTTP/1.1 302 Found\r\nLocation: /signed/download.aspx?token=a%2Fb+c&v=$index\r\nSet-Cookie: route=next; Path=/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        } else "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes $start-${start + 3}/50000000000\r\nContent-Length: 4\r\nConnection: close\r\n\r\nDATA"
                        socket.getOutputStream().write(reply.toByteArray())
                    }
                }
            }
            try {
                val connections = RangeConnections({ mapOf("Cookie" to "session=keep", "X-GD-Shield" to "shield", "User-Agent" to "GDStream-Test") })
                repeat(2) {
                    val session = IsoReadSession()
                    val result = IsoRangeReader.readFully("http://127.0.0.1:${server.localPort}/download.aspx?token=original%2F+value#name=Disc.iso", start, start + 3,
                        open = { from, to -> connections.open("http://127.0.0.1:${server.localPort}/download.aspx?token=original%2F+value#name=Disc.iso", "bytes=$from-$to", session = session) }, session = session)
                    assertEquals("DATA", result.toString(Charsets.US_ASCII))
                }
                job.get(5, TimeUnit.SECONDS)
                assertTrue(requests[0].startsWith("GET /download.aspx?token=original%2F+value HTTP"))
                assertTrue(requests[2].startsWith("GET /download.aspx?token=original%2F+value HTTP"))
                assertTrue(requests[1].startsWith("GET /signed/download.aspx?token=a%2Fb+c&v=0 HTTP"))
                requests.forEach {
                    assertTrue(it.contains("Range: bytes=$start-${start + 3}"))
                    assertTrue(it.contains("User-Agent: GDStream-Test"))
                    assertFalse(it.contains("Connection: close", true))
                    assertTrue(it.contains("Cache-Control: no-cache", true))
                    assertTrue(it.contains("session=keep"))
                    assertTrue(it.contains("X-GD-Shield: shield"))
                }
                assertTrue(requests[1].contains("route=next"))
            } finally { pool.shutdownNow() }
        }
    }

    @Test fun clientBrokenPipeIsIgnoredButUpstreamResetHasVirtualAndPhysicalDiagnostics() {
        val file = IsoVirtualFile(listOf(start to 192L, (start + 500) to 192L), true)
        val pool = Executors.newCachedThreadPool()
        try {
            file.serve("GET", "bytes=187-200", "video/mp2t", object : ByteArrayOutputStream() {
                override fun write(b: ByteArray, off: Int, len: Int) { throw SocketException("Broken pipe") }
            }, pool) { _, length -> ByteArray(length) }
            val error = assertThrows(IsoProxyReadException::class.java) {
                file.serve("GET", "bytes=187-200", "video/mp2t", ByteArrayOutputStream(), pool) { _, _ ->
                    throw IsoRangeException(start + 500, start + 691, 206, "http://origin/download.aspx?token=secret", 3, SocketException("ECONNRESET"))
                }
            }
            assertEquals(187L, error.start)
            assertEquals("$start-${start + 191},${start + 500}-${start + 691}", file.physicalRanges(error.start, error.count))
            assertTrue(isoFailureDetails(error).contains("HTTP 206"))
            assertTrue(isoFailureDetails(error).contains("java.net.SocketException: ECONNRESET"))
            val unavailable = ByteArrayOutputStream()
            assertThrows(IsoProxyReadException::class.java) {
                file.serve("GET", "bytes=187-200", "video/mp2t", unavailable, pool) { _, _ ->
                    throw IsoRangeException(start, start + 191, 404, "http://worker/movie", 4, IOException())
                }
            }
            assertTrue(unavailable.toString("US-ASCII").startsWith("HTTP/1.1 404 Not Found\r\n"))
        } finally { pool.shutdownNow() }
    }

    @Test fun largePhysicalReadsAreSplitIntoBoundedWindowsAndNeverDrainInputOnClose() {
        val requested = ArrayList<Pair<Long, Long>>()
        val connections = ArrayList<Connection>()
        val length = IsoRangeReader.WINDOW_BYTES * 2 + 17
        val data = IsoRangeReader.readFully("http://origin/download.aspx?expiry=1&mac=secret", start, start + length - 1,
            open = { from, to ->
                requested.add(from to to)
                object : Connection(206, "bytes $from-$to/50000000000", ByteArray((to - from + 1).toInt()) { 7 }) {
                    override fun getInputStream(): InputStream = object : ByteArrayInputStream(body) {
                        override fun close() { fail("InputStream.close would drain the origin response") }
                    }
                }.also { connections.add(it) }
            })
        assertEquals(length, data.size)
        assertTrue(data.all { it == 7.toByte() })
        assertEquals(3, requested.size)
        assertEquals(start, requested.first().first)
        assertEquals(start + length - 1, requested.last().second)
        assertTrue(requested.all { (from, to) -> to - from + 1 <= 16 * 1024 * 1024 })
        assertTrue(connections.all { it.closed })
    }

    @Test fun abortedClientSocketsDisconnectBlockedReadsAndImmediatelyReleaseBothPermits() {
        assertCancelledProbes { clients -> clients.forEach { it.close() } }
    }

    @Test fun serviceShutdownClosesProxySocketsAndReleasesBothUpstreamPermits() {
        try { assertCancelledProbes { SecurityVaultModule.stopArchiveStreams("Recents or idle timeout") } }
        finally { ArchiveProxyStreams.registry.resume() }
    }

    private fun assertCancelledProbes(abort: (List<java.net.Socket>) -> Unit) {
        val pool = Executors.newCachedThreadPool()
        val entered = CountDownLatch(2)
        val disconnected = CountDownLatch(2)
        val sessions = List(2) { IsoReadSession() }
        val clients = ArrayList<java.net.Socket>()
        val accepted = ArrayList<java.net.Socket>()
        val watches = ArrayList<IsoClientWatch>()
        val connections = ArrayList<Connection>()
        val registrations = ArrayList<AutoCloseable>()
        ArchiveProxyStreams.registry.resume()
        ServerSocket(0).use { listener ->
            try {
                val jobs = sessions.map { session ->
                    clients.add(java.net.Socket("127.0.0.1", listener.localPort))
                    val socket = listener.accept().also { accepted.add(it) }
                    registrations.add(ArchiveProxyStreams.registry.register("cancel-test-${session.id}", true) { reason -> socket.close(); session.cancel(reason) })
                    watches.add(IsoClientWatch(socket, session, pool))
                    val unblock = CountDownLatch(1)
                    val connection = object : Connection(206, "bytes $start-${start + 3}/50000000000", ByteArray(4)) {
                        override fun disconnect() {
                            if (!closed) { super.disconnect(); disconnected.countDown(); unblock.countDown() }
                        }
                        override fun getInputStream(): InputStream = object : InputStream() {
                            override fun read(): Int {
                                entered.countDown()
                                // Model Android socket reads that ignore worker interruption.
                                while (unblock.count > 0) try { unblock.await() } catch (_: InterruptedException) { }
                                throw SocketException("Socket closed by disconnect")
                            }
                            override fun close() { fail("Must disconnect, never drain InputStream") }
                        }
                    }.also { connections.add(it) }
                    pool.submit {
                        assertThrows(java.io.InterruptedIOException::class.java) {
                            IsoRangeReader.readFully("http://origin/download.aspx", start, start + 3,
                                open = { _, _ -> connection }, session = session)
                        }
                    }
                }
                assertTrue(entered.await(5, TimeUnit.SECONDS))
                abort(clients) // Actual socket EOF or the service's production shutdown entry point.
                assertTrue("All upstream sockets must disconnect promptly", disconnected.await(1, TimeUnit.SECONDS))
                jobs.forEach { it.get(1, TimeUnit.SECONDS) }
                sessions.forEach { it.cancel("duplicate cancellation must not double-release") }
                val next = pool.submit<ByteArray> {
                    IsoRangeReader.readFully("http://origin/download.aspx", start, start + 3,
                        open = { from, to -> Connection(206, "bytes $from-$to/50000000000", byteArrayOf(1, 2, 3, 4)) })
                }
                assertArrayEquals(byteArrayOf(1, 2, 3, 4), next.get(1, TimeUnit.SECONDS))
                assertTrue(connections.all { it.closed })
                // Also proves cancelled workers did not double-release and raise the two-request limit.
                parallelProbesNeverExceedTwoUpstreamReads()
            } finally {
                sessions.forEach { it.cancel("test cleanup") }
                watches.forEach { it.close() }
                registrations.forEach { it.close() }
                clients.forEach { it.close() }; accepted.forEach { it.close() }
                pool.shutdownNow()
            }
        }
    }

    @Test fun proxyAndUpstreamDiagnosticsReachThePersistentLogAndExport() {
        val file = java.io.File.createTempFile("gdstream-debug-", ".log.txt").apply { deleteOnExit() }
        val store = DebugLogStore(file)
        val bootExported = CountDownLatch(1)
        val mirrored = CountDownLatch(1)
        var exported = ""
        var appended = false
        DebugLogger.attach(store) { text, append ->
            exported = if (append) exported + text else text
            if ("APP_BOOT" in text) bootExported.countDown()
            if ("ISO_UPSTREAM_ERR" in text) { appended = append; mirrored.countDown() }
        }
        DebugLogger.log("APP_BOOT", "before playback")
        assertTrue(bootExported.await(3, TimeUnit.SECONDS))
        val pool = Executors.newCachedThreadPool()
        try {
            val virtual = IsoVirtualFile(listOf(start to 8L), false)
            val session = IsoReadSession()
            virtual.serve("GET", "bytes=1-3", "video/mp2t", ByteArrayOutputStream(), pool, session) { offset, count ->
                virtual.readRaw(offset, count) { from, to ->
                    IsoRangeReader.readFully("http://origin/download.aspx?expiry=1&mac=secret", from, to,
                        open = { a, b -> Connection(206, "bytes $a-$b/50000000000", ByteArray(count)) }, session = session)
                }
            }
            assertThrows(IsoRangeException::class.java) {
                IsoRangeReader.readFully("http://origin/download.aspx?mac=secret", start, start + 3,
                    open = { _, _ -> Connection(403, null, ByteArray(0)) })
            }
            val text = store.snapshot()
            for (tag in listOf("ISO_PROXY_REQUEST", "ISO_PROXY_MAP", "ISO_PROXY_STATUS", "ISO_PROXY_CHUNK_COMPLETE",
                "ISO_UPSTREAM_RANGE", "ISO_UPSTREAM_STATUS", "ISO_UPSTREAM_COMPLETE", "ISO_UPSTREAM_ERR")) {
                assertTrue("Missing $tag in persisted log", text.contains("[$tag]"))
            }
            assertTrue(text.contains("physical=${start + 1}-${start + 3}"))
            assertTrue(text.contains("HTTP 403"))
            assertTrue(text.contains("java.io.IOException: Expected HTTP 206, got 403"))
            assertFalse(text.contains("mac=secret"))
            assertTrue(mirrored.await(3, TimeUnit.SECONDS))
            assertTrue(exported.contains("ISO_PROXY_CHUNK_COMPLETE"))
            assertTrue(exported.contains("APP_BOOT"))
            assertTrue("Playback must append after the earlier APP_BOOT export", appended)
            DebugLogStore(file).append("APP_BOOT", "reopened")
            assertFalse(DebugLogStore(file).snapshot().contains("ISO_UPSTREAM_ERR"))
        } finally { pool.shutdownNow() }
    }
}

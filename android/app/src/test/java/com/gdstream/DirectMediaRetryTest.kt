package com.gdstream

import androidx.media3.common.C
import androidx.media3.datasource.DataSourceInputStream
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.source.LoadEventInfo
import androidx.media3.exoplayer.source.MediaLoadData
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.LoadErrorInfo
import java.io.EOFException
import java.io.IOException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.ExecutionException
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class DirectMediaRetryTest {
    @Test fun progressivePlayerHookReopensTheSameByteAfterA79SecondGatewayOutage() {
        val pool = java.util.concurrent.Executors.newSingleThreadExecutor()
        try {
            java.net.ServerSocket(0).use { server ->
                server.soTimeout = 5000
                val elapsedMs = java.util.concurrent.atomic.AtomicLong()
                val requests = pool.submit<List<List<String>>> {
                    List(networkDelays.size + 1) {
                        server.accept().use { socket ->
                            val reader = socket.getInputStream().bufferedReader()
                            val headers = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
                            val reply = if (elapsedMs.get() < 79_000L) "503 Unavailable\r\nRetry-After: 0\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                            else "206 Partial Content\r\nContent-Range: bytes 89000000000-89000000003/90000000000\r\nContent-Length: 4\r\nConnection: close\r\n\r\nDATA"
                            socket.getOutputStream().write("HTTP/1.1 $reply".toByteArray())
                            headers
                        }
                    }
                }
                val url = "http://127.0.0.1:${server.localPort}/Movie%20Name.mp4?sig=a%2Fb+c"
                val hook = requireNotNull(VideoPlayerModule.archiveHttp(url, emptyMap(), 3))
                assertTrue(hook.second is DirectHttpLoadPolicy)
                val spec = DataSpec.Builder().setUri(url).setPosition(89_000_000_000L).setLength(4).build()
                for ((index, expectedDelay) in networkDelays.withIndex()) {
                    val failure = assertThrows(HttpDataSource.InvalidResponseCodeException::class.java) {
                        DataSourceInputStream(hook.first.createDataSource(), spec).use { it.readBytes() }
                    }
                    assertEquals(503, failure.responseCode)
                    val delay = hook.second.getRetryDelayMsFor(loadError(spec, failure, index + 1))
                    assertEquals(expectedDelay, delay)
                    elapsedMs.addAndGet(delay)
                }
                val bytes = DataSourceInputStream(hook.first.createDataSource(), spec).use { it.readBytes() }
                assertEquals("DATA", bytes.decodeToString())
                val received = requests.get(5, java.util.concurrent.TimeUnit.SECONDS)
                assertTrue(received.all { "Range: bytes=89000000000-89000000003" in it && it.first().contains("Movie%20Name.mp4?sig=a%2Fb+c") })
            }
        } finally { pool.shutdownNow() }
    }

    @Test fun revalidatesTheSameRangeOnEachRetryAndMedia3SurfacesTheLastStatus() {
        val url = "https://worker/0:/Big%20Movie.mkv?sig=a%2Fb+c"
        val requests = mutableListOf<Request>()
        val delays = mutableListOf<Long>()
        for (code in listOf(404, 408, 429, 500, 502, 503, 504, 403, 206)) {
            requests.clear()
            delays.clear()
            val client = OkHttpClient.Builder()
                .addInterceptor(DirectMediaRetryInterceptor { _, delay -> delays += delay })
                .addInterceptor { chain ->
                    val request = chain.request()
                    requests += request
                    Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(code)
                        .message("media").body("".toResponseBody()).build()
                }.build()
            val get = Request.Builder().url(url).header("Range", "bytes=89000000000-").build()
            client.newCall(get).execute().use { assertEquals(code, it.code) }
            assertEquals(if (code in setOf(206, 403, 502, 503)) emptyList() else listOf(400L, 1000L, 2200L, 4000L), delays)
            assertNull(requests.first().header("Cache-Control"))
            assertEquals(delays.size + 1, requests.size)
            assertTrue(requests.drop(1).all { it.header("Cache-Control") == "no-cache" })
            assertTrue(requests.all { it.header("Range") == "bytes=89000000000-" && it.url.toString() == url })
        }
        val spec = DataSpec.Builder().setUri(url).build()
        val failure = HttpDataSource.InvalidResponseCodeException(404, "Not Found", null, emptyMap(), spec, byteArrayOf())
        val info = LoadErrorInfo(LoadEventInfo(0, spec, 0), MediaLoadData(C.DATA_TYPE_MEDIA), failure, 1)
        assertEquals(C.TIME_UNSET, DirectHttpLoadPolicy().getRetryDelayMsFor(info))
    }
    private val networkDelays = listOf(
        1000L, 1500L, 2500L, 3500L, 4000L, 4500L, 5000L,
        5500L, 5500L, 5500L, 5500L, 6000L, 6000L, 6000L, 6000L, 6000L, 6000L
    )

    private fun loadError(spec: DataSpec, error: IOException, attempt: Int) =
        LoadErrorInfo(LoadEventInfo(1, spec, 0), MediaLoadData(C.DATA_TYPE_MEDIA), error, attempt)

    @Test fun directOkHttpRetriesTheDeviceDnsChainUntilMobileRegistrationCompletes() {
        val log = DebugLogStore(java.io.File.createTempFile("direct-retries", ".log").apply { deleteOnExit() })
        DebugLogger.attach(log)
        val url = "https://media.test/0:/Scene.2026.mkv?sig=private-fixture"
        val spec = DataSpec.Builder().setUri(url).setPosition(4_500_000_000L).build()
        val hook = requireNotNull(VideoPlayerModule.archiveHttp(url, emptyMap(), 3))
        assertTrue(hook.first.createDataSource() is androidx.media3.datasource.okhttp.OkHttpDataSource)
        val policy = hook.second
        assertEquals(17, policy.getMinimumLoadableRetryCount(C.DATA_TYPE_MEDIA))
        assertEquals(17, policy.getMinimumLoadableRetryCount(C.DATA_TYPE_MEDIA_PROGRESSIVE_LIVE))

        // Android's non-SDK resolver exception is present in the device runtime.
        val gai = Class.forName("android.system.GaiException")
            .getConstructor(String::class.java, Int::class.javaPrimitiveType).newInstance("getaddrinfo", -5) as Throwable
        val dns = UnknownHostException("private-host").apply { initCause(gai) }
        val error = HttpDataSource.HttpDataSourceException.createForIOException(
            IOException(ExecutionException(dns)), spec, HttpDataSource.HttpDataSourceException.TYPE_OPEN)
        val delays = (1..17).map { policy.getRetryDelayMsFor(loadError(spec, error, it)) }
        assertEquals(networkDelays, delays)
        assertEquals(50_000L, delays.take(12).sum())
        assertEquals(80_000L, delays.sum())
        assertEquals(C.TIME_UNSET, policy.getRetryDelayMsFor(loadError(spec, error, 18)))
        val lines = log.snapshot().lines().filter { "[EXO_LOAD_RETRY]" in it }
        assertEquals(delays.mapIndexed { i, d -> "attempt=${i + 1} delayMs=$d err=GaiException" },
            lines.map { it.substringAfter("[EXO_LOAD_RETRY] ") })
    }

    @Test fun registeredArchivesAndOtherNamedFormatsKeepTheirExistingRetryWindow() {
        for (url in listOf("https://media.test/feature.m2ts", "http://127.0.0.1:8888/zip/id/feature.mkv")) {
            val hook = requireNotNull(VideoPlayerModule.archiveHttp(url, emptyMap(), 3))
            assertEquals(6, hook.second.getMinimumLoadableRetryCount(C.DATA_TYPE_MEDIA))
        }
        for (url in listOf("https://worker.test/0:/Movie.MP4", "https://worker.test/stream/42")) {
            val hook = requireNotNull(VideoPlayerModule.archiveHttp(url, emptyMap(), 3))
            assertEquals(17, hook.second.getMinimumLoadableRetryCount(C.DATA_TYPE_MEDIA))
        }
    }

    @Test fun directPolicyFindsDeepNetworkCausesAndKeepsPermanentFailuresTerminal() {
        val url = "https://media.test/download.aspx?file=feature.mp4"
        val policy = requireNotNull(VideoPlayerModule.archiveHttp(url, emptyMap(), 3)).second
        val spec = DataSpec.Builder().setUri(url).build()
        fun deep(root: Throwable): IOException = (1..18).fold(IOException(root)) { cause, _ -> IOException(cause) }
        fun status(code: Int) = HttpDataSource.InvalidResponseCodeException(code, "", null, emptyMap(), spec, byteArrayOf())
        for (cause in listOf(UnknownHostException(), SocketException(), SocketTimeoutException(), EOFException(), status(502), status(503))) {
            val error = deep(cause)
            assertEquals(networkDelays, (1..17).map { policy.getRetryDelayMsFor(loadError(spec, error, it)) })
            assertEquals(C.TIME_UNSET, policy.getRetryDelayMsFor(loadError(spec, error, 18)))
        }
        for (error in listOf(deep(status(403)), deep(status(404)), java.io.FileNotFoundException())) {
            assertEquals(C.TIME_UNSET, policy.getRetryDelayMsFor(loadError(spec, error, 1)))
        }
        assertEquals(C.TIME_UNSET, policy.getRetryDelayMsFor(loadError(spec, IOException("other IO"), 5)))
    }

    @Test fun loopbackArchiveKeepsItsSixRetryHandoverWindow() {
        val url = "http://127.0.0.1:8888/zip/member/episode.mp4"
        val policy = requireNotNull(VideoPlayerModule.archiveHttp(url, emptyMap(), 3)).second
        val spec = DataSpec.Builder().setUri(url).build()
        val errors = listOf<java.io.IOException>(
            java.net.UnknownHostException("EAI_NODATA"), java.net.SocketException("reset"),
            java.net.SocketTimeoutException("read timeout"),
            HttpDataSource.HttpDataSourceException(java.net.UnknownHostException(), spec,
                androidx.media3.common.PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, HttpDataSource.HttpDataSourceException.TYPE_OPEN),
            HttpDataSource.InvalidResponseCodeException(502, "Bad Gateway", null, emptyMap(), spec, byteArrayOf()),
            HttpDataSource.InvalidResponseCodeException(503, "Unavailable", null, emptyMap(), spec, byteArrayOf())
        )
        assertEquals(6, policy.getMinimumLoadableRetryCount(C.DATA_TYPE_MEDIA))
        for (error in errors) {
            val delays = (1..7).map { count -> policy.getRetryDelayMsFor(
                LoadErrorInfo(LoadEventInfo(1, spec, 0), MediaLoadData(C.DATA_TYPE_MEDIA), error, count)) }
            assertEquals(listOf(1000L, 1500L, 2500L, 3500L, 4000L, 4000L, C.TIME_UNSET), delays)
            assertEquals(12_500L, delays.take(5).sum())
            assertEquals(16_500L, delays.take(6).sum())
        }
    }

}

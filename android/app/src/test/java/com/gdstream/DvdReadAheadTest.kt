package com.gdstream

import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test

class DvdReadAheadTest {
    private val block = IsoChunkCache.BLOCK_BYTES.toLong()
    private val base = 5_000_000_000L
    private val file = IsoVirtualFile(listOf(base to 20 * block), false)
    private val id = "dvd-ahead"

    @Test fun dvdInputReadsOverlapButRenditionsShareOneOrderedEncode() {
        val pool = java.util.concurrent.Executors.newFixedThreadPool(3)
        val segments = DvdSegmentCache()
        val entered = CountDownLatch(1)
        val nextReading = CountDownLatch(1)
        val release = CountDownLatch(1)
        val reads = ConcurrentLinkedQueue<Int>()
        val encoded = ConcurrentLinkedQueue<Int>()
        fun request(index: Int, lane: Int) = pool.submit<DvdProxy.Encoded> {
            segments.segment(id, index, 2, IsoReadSession(), false, true, lane) { i, _, _ ->
                reads.add(i)
                if (i == 0) {
                    entered.countDown()
                    check(release.await(5, TimeUnit.SECONDS))
                } else nextReading.countDown()
                fun(): DvdProxy.Encoded {
                    encoded.add(i)
                    return DvdProxy.Encoded(byteArrayOf(i.toByte()), DvdSubtitleWindow(0, 1, emptyList()), 0)
                }
            }
        }
        try {
            val first = request(0, 1)
            assertTrue(entered.await(3, TimeUnit.SECONDS))
            val duplicate = request(0, 2)
            val next = request(1, 3)
            assertTrue(nextReading.await(3, TimeUnit.SECONDS))
            assertTrue(encoded.isEmpty())
            release.countDown()
            assertSame(first.get(3, TimeUnit.SECONDS), duplicate.get(3, TimeUnit.SECONDS))
            next.get(3, TimeUnit.SECONDS)
            assertEquals(listOf(0, 1), reads.toList())
            assertEquals(listOf(0, 1), encoded.toList())
        } finally { release.countDown(); pool.shutdownNow() }
    }

    @Test fun fiveConcurrentRequestsSurviveSocketCloseAndCancelOnSeekAndStop() {
        val cache = IsoChunkCache()
        val segments = DvdSegmentCache()
        val registry = ArchiveProxyStreams.registry
        registry.resume()
        registry.resumePlayback(id)
        fun startWindow(index: Int) {
            val started = CountDownLatch(5)
            val requests = ConcurrentLinkedQueue<Long>()
            val cancelled = CountDownLatch(5)
            segments.prime(id) { window ->
                cache.prefetchDvd(file, index * block, window) { from, to, flight ->
                    IsoRangeReader.readFully("https://example.test/disc.iso", from, to, open = { first, _ ->
                        flight.onCancel { cancelled.countDown() }
                        requests.add(first)
                        started.countDown()
                        // Simulate a Worker waiting for headers while holding its real read permit.
                        flight.awaitRetry(30_000)
                        error("Stale DVD read outlived its playback")
                    }, session = flight, playbackWindow = true)
                }
            }
            assertTrue("expected five concurrent requests", started.await(5, TimeUnit.SECONDS))
            assertEquals((index until index + 5).map { base + it * block }.toSet(), requests.toSet())
            if (index == 0) segments.cancelPrefetch(id)
            else registry.cancelStream(id, "player stopped", stopPlayback = true)
            assertEquals("all stale owners cancelled synchronously", 0L, cancelled.count)
        }
        try {
            startWindow(0)
            startWindow(12)
        } finally {
            segments.cancelPrefetch(id)
            registry.resumePlayback(id)
            cache.clear()
        }
    }

    @Test fun rollingWindowStartsBeforeEncodingAndReusesOverlapAfterHttpResponse() {
        val cache = IsoChunkCache()
        val segments = DvdSegmentCache()
        ArchiveProxyStreams.registry.resume()
        val requests = ConcurrentLinkedQueue<Long>()
        val starts = CountDownLatch(5)
        val release = CountDownLatch(1)
        val next = CountDownLatch(1)
        val encoded = ConcurrentLinkedQueue<Int>()
        fun fetch(from: Long, to: Long, owner: IsoReadSession): ByteArray {
            requests.add(from)
            starts.countDown()
            check(release.await(5, TimeUnit.SECONDS))
            return owner.blockBuffer((to - from + 1).toInt()).apply {
                val value = ((from - base) / block).toByte()
                this[0] = value
                this[lastIndex] = value
            }
        }
        fun demand(index: Int) {
            val socket = IsoReadSession()
            try {
                segments.segment(id, index, 2, socket, true, readAhead = { owner ->
                    cache.prefetchDvd(file, index * block, owner, ::fetch)
                }) { n, owner, _ ->
                    if (n == 0) {
                        assertTrue(starts.await(5, TimeUnit.SECONDS))
                        release.countDown()
                    }
                    val at = base + (n + 1) * block
                    assertArrayEquals(byteArrayOf(n.toByte(), (n + 1).toByte()),
                        cache.read(at - 1, at, base, base + file.size - 1, owner, fetch = ::fetch))
                    encoded.add(n)
                    if (n == 1) next.countDown()
                    fun() = DvdProxy.Encoded(byteArrayOf(n.toByte()), DvdSubtitleWindow(0, 1, emptyList()), 0)
                }
            } finally { socket.cancel() }
        }
        try {
            demand(0)
            assertTrue("N+1 starts without another HTTP request", next.await(5, TimeUnit.SECONDS))
            assertEquals(listOf(0, 1), encoded.toList())
            demand(1)
            demand(2)
            for (i in 2..6) {
                val at = base + i * block
                cache.read(at, at, base, base + file.size - 1, IsoReadSession(), fetch = ::fetch)
            }
            assertEquals((0..6).map { base + it * block }, requests.sorted())
            assertEquals(listOf(0, 1, 2), encoded.toList())
            assertTrue(cache.cachedBytes() <= 5 * block)
        } finally {
            release.countDown()
            segments.cancelPrefetch(id)
            cache.clear()
        }
    }

    @Test fun discontinuousTitleSkipsHolesAndClipsEveryPhysicalTail() {
        val title = IsoVirtualFile(listOf(base to block + 2048, -1L to 2048, 8192L to block + 4096), false)
        assertEquals(listOf(base until base + block, base + block until base + block + 2048,
            8192L until 8192L + block, 8192L + block until 8192L + block + 4096),
            title.dvdBlocks(block - 1, 5).toList())
        assertEquals(listOf(8192L + block until 8192L + block + 4096), title.dvdBlocks(title.size - 1, 5).toList())
        assertTrue(title.dvdBlocks(title.size, 5).isEmpty())
    }
}

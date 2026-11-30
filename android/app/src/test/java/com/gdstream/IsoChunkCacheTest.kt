package com.gdstream

import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class IsoChunkCacheTest {
    private val base = 42_000_000_000L
    private val block = IsoChunkCache.BLOCK_BYTES.toLong()

    private fun awaitReaders(cache: IsoChunkCache, count: Int) {
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(3)
        while (cache.activeReaders() != count && System.nanoTime() < until) Thread.yield()
        assertEquals(count, cache.activeReaders())
    }

    @Test fun thumbnailsPeekAcrossLateDiscBlocksWithoutStartingAnUpstreamRead() {
        val caches = IsoChunkCaches()
        val owner = IsoReadSession()
        val url = "https://example.org/disc.iso"
        val size = 100L * 1024 * 1024 * 1024
        val boundary = size - block
        val cache = caches.acquire(url, owner, size)
        val reads = AtomicInteger()
        fun load(start: Long) = cache.read(start, start, 0, size - 1, owner) { from, to, flight ->
            reads.incrementAndGet()
            flight.blockBuffer((to - from + 1).toInt()).apply {
                this[0] = 12
                this[lastIndex] = 34
            }
        }
        try {
            assertNull(caches.peek(url, size, boundary - 1, boundary))
            load(boundary - 1)
            assertNull(caches.peek(url, size, boundary - 1, boundary))
            assertEquals(1, reads.get())
            load(boundary)
            assertArrayEquals(byteArrayOf(34, 12), caches.peek(url, size, boundary - 1, boundary))
            assertNull(caches.peek(url + "?other-title", size, boundary, boundary))
            assertEquals(2, reads.get())
        } finally { owner.cancel(); caches.clear() }
    }

    @Test fun eachActiveDiscKeepsItsOwnCacheAndTheCurrentDiscSurvivesBetweenRequests() {
        val caches = IsoChunkCaches()
        val a = IsoReadSession()
        val b = IsoReadSession()
        val seek = IsoReadSession()
        try {
            val discA = caches.acquire("https://origin/folder/../iso?id=a#title", a)
            val discB = caches.acquire("https://origin/iso?id=b", b)
            assertNotSame(discA, discB)
            assertSame(discA, caches.acquire("https://origin/iso?id=a", seek))
            a.cancel()
            b.cancel()
            seek.cancel()
            assertSame(discA, caches.acquire("https://origin/iso?id=a", IsoReadSession()))
            assertSame(discB, caches.acquire("https://origin/iso?id=b", IsoReadSession()))
        } finally { caches.clear() }
    }

    @Test fun allDiscsShareThirtyTwoDiskSlotsAndTrimDuringAFetchPreventsReadmission() {
        val caches = IsoChunkCaches()
        val session = IsoReadSession()
        val discs = listOf("a", "b").map { caches.acquire("https://origin/$it", session) }
        try {
            repeat(36) { i ->
                val start = i * 1024L
                discs[i % 2].read(start, start, 0, 36 * 1024L - 1, session, blockBytes = 1024) { _, _, _ -> ByteArray(1024) }
            }
            assertEquals(32 * 1024, discs.sumOf { it.cachedBytes() })
            discs.first().read(0, 0, 0, 99, session) { _, _, _ ->
                caches.evict()
                ByteArray(100)
            }
            assertEquals(0, discs.sumOf { it.cachedBytes() })
        } finally { session.cancel(); caches.clear() }
    }

    @Test fun reusingFetchBufferDoesNotOverwriteEarlierDiskBlocks() {
        val cache = IsoChunkCache()
        val session = IsoReadSession()
        val size = block * 3
        var previous: ByteArray? = null
        try {
            repeat(3) { i ->
                val start = i * block
                cache.prefetch(listOf(start until start + block), size, session) { _, _, owner ->
                    owner.blockBuffer(block.toInt()).also { bytes ->
                        previous?.let { assertSame(it, bytes) }
                        bytes[0] = i.toByte()
                        previous = bytes
                    }
                }.single().get(5, TimeUnit.SECONDS)
            }
            repeat(3) { i ->
                val start = i * block
                assertEquals(i.toByte(), cache.read(start, start, 0, size - 1, session) { _, _, _ ->
                    error("Expected a disk hit")
                }.single())
            }
        } finally { session.cancel(); cache.clear() }
    }

    @Test fun completedSeekBlocksSurviveSixHeapLeasesAndDiskPressureUntilBothClientsLeave() {
        val store = IsoBlockStore()
        val cache = IsoChunkCache(blocks = store)
        val other = IsoChunkCache(blocks = store)
        val size = 16 * block
        val file = IsoVirtualFile(listOf(0L to size), false)
        val video = IsoReadSession()
        val audio = IsoReadSession()
        val warm = IsoReadSession()
        val entered = CountDownLatch(6)
        val release = CountDownLatch(1)
        val requests = java.util.concurrent.ConcurrentLinkedQueue<Long>()
        fun fetch(start: Long, end: Long, owner: IsoReadSession): ByteArray {
            requests.add(start)
            entered.countDown()
            check(release.await(10, TimeUnit.SECONDS))
            return owner.blockBuffer((end - start + 1).toInt()).also { it[19] = (start / block).toByte() }
        }
        fun readFromDisk(i: Int) = cache.read(i * block + 19, i * block + 19, 0, size - 1, audio) { _, _, _ ->
            error("duplicate upstream fetch for block $i")
        }.single()
        try {
            // Seven simultaneous requests compete for the real pool of six 8 MiB arrays.
            val pending = cache.prefetch(listOf(block until 8 * block), size, warm, priority = true, fetch = ::fetch)
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            for (client in listOf(audio, video))
                cache.requestHlsSegment(file, 2 * block, 4 * block, size, client, seek = false, fetch = ::fetch)
            assertTrue(cache.prefetchHls(file, 10 * block, size, warm, false, ::fetch).isEmpty())
            release.countDown()
            pending.forEach { it.get(10, TimeUnit.SECONDS) }
            for (i in 1..7) assertEquals(i.toByte(), readFromDisk(i))
            video.cancel()
            // Change the retention window, then fill all 32 shared disk slots from another source.
            cache.requestHlsSegment(file, 15 * block, 16 * block, size, warm, seek = true, fetch = ::fetch)
            assertEquals(15.toByte(), readFromDisk(15))
            repeat(36) { i ->
                other.read(i.toLong(), i.toLong(), 0, 35, warm, blockBytes = 1) { _, _, _ -> byteArrayOf(42) }
            }
            assertEquals(2.toByte(), readFromDisk(2))
            assertEquals(3.toByte(), readFromDisk(3))
            assertEquals((1..7).map { it * block } + 15 * block, requests.sorted())
        } finally {
            release.countDown()
            video.cancel()
            audio.cancel()
            warm.cancel()
            cache.clear()
            other.clear()
        }
    }

    @Test fun segmentReadAheadUsesTwoWorkersAndSharesAllThreeBlocksWithDemandReads() {
        val cache = IsoChunkCache()
        val size = 3 * block
        val entered = CountDownLatch(2)
        val release = CountDownLatch(1)
        val done = CountDownLatch((size / block).toInt())
        val calls = AtomicInteger()
        try {
            cache.prefetch(listOf(0L until size), size, IsoReadSession()) { from, to, _ ->
                calls.incrementAndGet()
                entered.countDown()
                assertTrue(release.await(5, TimeUnit.SECONDS))
                done.countDown()
                ByteArray((to - from + 1).toInt()) { (from / block).toByte() }
            }
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            assertEquals(2, calls.get())
            release.countDown()
            assertTrue(done.await(5, TimeUnit.SECONDS))
            repeat((size / block).toInt()) { i ->
                val pos = i * block
                val bytes = cache.read(pos, pos, 0, size - 1, IsoReadSession()) { _, _, _ -> error("duplicate GET") }
                assertEquals(i.toByte(), bytes.single())
            }
        } finally { release.countDown(); cache.clear() }
    }

    @Test fun slidingPlaybackWindowFetchesOnlyNewPhysicalBlocksAcrossExtents() {
        val cache = IsoChunkCache()
        val session = IsoReadSession()
        val size = 12 * block
        val file = IsoVirtualFile(listOf(0L to block, 6 * block to 6 * block), true)
        val requests = java.util.concurrent.ConcurrentLinkedQueue<Long>()
        fun warm(start: Long) {
            cache.prefetchPlayback(file, start, size, session, seek = start == 0L) { from, to, _ ->
                requests.add(from / block)
                ByteArray((to - from + 1).toInt())
            }.forEach { it.get(3, TimeUnit.SECONDS) }
        }
        try {
            warm(0)
            assertEquals(listOf(0L, 6L, 7L, 8L, 9L, 10L), requests.sorted())
            // Advance into the second extent using the exposed 188-byte packet offsets.
            warm((block / 192 + 1) * 188)
            assertEquals(listOf(0L, 6L, 7L, 8L, 9L, 10L, 11L), requests.sorted())
            for (i in 6L..11L) {
                cache.read(i * block, i * block, 0, size - 1, session) { _, _, _ -> error("window cache miss") }
            }
        } finally { session.cancel(); cache.clear() }
    }

    @Test fun hlsReadsShareFlightsAndKeepTrailingBlocksForLaggingAudio() {
        val size = 32 * block
        val file = IsoVirtualFile(listOf(0L to size), false)
        val cache = IsoChunkCache()
        val video = IsoReadSession()
        val audio = IsoReadSession()
        val release = CountDownLatch(1)
        val calls = java.util.concurrent.ConcurrentLinkedQueue<Long>()
        fun fetch(start: Long, end: Long, owner: IsoReadSession): ByteArray {
            calls.add(start)
            check(release.await(5, TimeUnit.SECONDS))
            owner.checkActive()
            return ByteArray((end - start + 1).toInt())
        }
        try {
            val pending = cache.prefetchHls(file, 8 * block, size, video, false, ::fetch)
            val overlap = cache.prefetchHls(file, 9 * block, size, audio, false, ::fetch)
            assertEquals(6, pending.size)
            assertSame(pending[1], overlap[0])
            release.countDown()
            (pending + overlap).forEach { it.get(5, TimeUnit.SECONDS) }
            for (head in 10L..26L)
                cache.prefetchHls(file, head * block, size, video, false, ::fetch).forEach { it.get() }
            assertTrue(cache.playbackBlocks.any { it.start <= 26 * block - IsoChunkCache.HLS_TRAILING_BYTES && it.end >= 26 * block - IsoChunkCache.HLS_TRAILING_BYTES })
            cache.read(22 * block, 22 * block, 0, size - 1, audio) { _, _, _ -> error("lagging audio cache miss") }
            assertEquals(calls.distinct().size, calls.size)
        } finally { release.countDown(); video.cancel(); audio.cancel(); cache.clear() }
    }

    @Test fun sixReadersShareOneFetchAndOneAbortDoesNotCancelTheOthers() {
        val workers = Executors.newFixedThreadPool(4)
        val consumers = Executors.newFixedThreadPool(6)
        val cache = IsoChunkCache(4 * block.toInt(), workers)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val calls = AtomicInteger()
        val sessions = List(6) { IsoReadSession() }
        try {
            val tasks = sessions.map { session -> consumers.submit<ByteArray> {
                cache.read(base + 17, base + 100, base, base + 4 * block - 1, session) { from, to, owner ->
                    calls.incrementAndGet(); entered.countDown()
                    assertTrue(release.await(3, TimeUnit.SECONDS))
                    assertFalse(owner.isCancelled)
                    ByteArray((to - from + 1).toInt()) { 7 }
                }
            } }
            assertTrue(entered.await(3, TimeUnit.SECONDS))
            awaitReaders(cache, 6)
            sessions[0].cancel("aborted probe")
            awaitReaders(cache, 5)
            release.countDown()
            assertThrows(java.util.concurrent.ExecutionException::class.java) { tasks[0].get(1, TimeUnit.SECONDS) }
            tasks.drop(1).forEach { assertArrayEquals(ByteArray(84) { 7 }, it.get(3, TimeUnit.SECONDS)) }
            assertEquals(1, calls.get())
        } finally { release.countDown(); cache.clear(); workers.shutdownNow(); consumers.shutdownNow() }
    }

    @Test fun seekAfterLastReaderClosesAttachesToTheOriginalRequest() {
        val workers = Executors.newSingleThreadExecutor()
        val consumers = Executors.newCachedThreadPool()
        val cache = IsoChunkCache(executor = workers)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val session = IsoReadSession()
        val calls = AtomicInteger()
        fun read(reader: IsoReadSession) = consumers.submit<ByteArray> {
            cache.read(base, base + 1, base, base + block - 1, reader) { from, to, owner ->
                calls.incrementAndGet()
                entered.countDown()
                assertTrue(release.await(3, TimeUnit.SECONDS))
                owner.checkActive()
                ByteArray((to - from + 1).toInt()) { 9 }
            }
        }
        try {
            val previous = read(session)
            assertTrue(entered.await(3, TimeUnit.SECONDS))
            session.cancel("seek")
            assertThrows(java.util.concurrent.ExecutionException::class.java) { previous.get(1, TimeUnit.SECONDS) }
            val next = read(IsoReadSession())
            awaitReaders(cache, 1)
            release.countDown()
            assertArrayEquals(byteArrayOf(9, 9), next.get(3, TimeUnit.SECONDS))
            assertEquals(1, calls.get())
        } finally { release.countDown(); cache.clear(); workers.shutdownNow(); consumers.shutdownNow() }
    }

    @Test fun nearbyAudioRequestPreservesVideoFlightAndFarSeekAbortsIt() {
        val cache = IsoChunkCache()
        val client = IsoReadSession()
        val entered = CountDownLatch(1)
        val aborted = CountDownLatch(1)
        val size = 20 * block
        try {
            cache.prefetch(listOf(0L until block), size, client) { _, _, owner ->
                owner.onCancel { aborted.countDown() }
                entered.countDown()
                aborted.await(5, TimeUnit.SECONDS)
                owner.checkActive()
                error("expected far seek")
            }
            assertTrue(entered.await(2, TimeUnit.SECONDS))
            fun warm(index: Int) = cache.prefetch(listOf(index * block until (index + 1) * block), size, client) { from, to, _ ->
                ByteArray((to - from + 1).toInt())
            }.single().get(2, TimeUnit.SECONDS)
            warm(3)
            assertEquals(1L, aborted.count)
            warm(10)
            assertTrue(aborted.await(1, TimeUnit.SECONDS))
        } finally { client.cancel(); cache.clear() }
    }

    @Test fun startupBlockSurvivesLruPressureAndAClosedPlaybackSession() {
        val cache = IsoChunkCache(2 * block.toInt())
        val session = IsoReadSession()
        val size = 4 * block
        try {
            repeat(4) { index ->
                cache.read(index * block, index * block, 0, size - 1, session) { from, to, _ ->
                    ByteArray((to - from + 1).toInt()) { (from / block).toByte() }
                }
            }
            session.cancel()
            cache.cancelFlights()
            val head = cache.read(0, block - 1, 0, size - 1, IsoReadSession()) { _, _, _ -> error("reopened upstream") }
            assertEquals(block.toInt(), head.size)
            assertEquals(0, head.last().toInt())
            assertEquals(2 * block, cache.cachedBytes().toLong())
        } finally { cache.clear() }
    }

    @Test fun twoPlaybackBlocksStartTogetherWhenOneRangeStalls() {
        val cache = IsoChunkCache()
        val client = IsoReadSession()
        val release = CountDownLatch(1)
        val started = CountDownLatch(2)
        val window = M2tsReadCursor().playbackWindow(5 * block + 192, 12 * block)
        try {
            val futures = cache.prefetch(listOf(window), 12 * block, client) { from, to, _ ->
                started.countDown()
                if (from == window.first) assertTrue(release.await(5, TimeUnit.SECONDS))
                ByteArray((to - from + 1).toInt())
            }
            assertTrue(started.await(3, TimeUnit.SECONDS))
            futures.drop(1).forEach { assertEquals(block, it.get(3, TimeUnit.SECONDS).toLong()) }
            assertFalse(futures.first().isDone)
        } finally {
            release.countDown()
            client.cancel()
            cache.clear()
        }
    }

    @Test fun m2tsCursorUsesDeliveredOffsetsAndClipsPriorityWindowAtEof() {
        val cursor = M2tsReadCursor()
        assertFalse(cursor.begin(1, 0))
        cursor.advance(1, block)
        assertFalse(cursor.begin(2, block - 4 * 1024 * 1024))
        assertTrue(cursor.begin(3, 5 * block + 192))
        assertFalse(cursor.advance(2, block))
        val size = 7 * block + 512
        assertEquals(listOf(5 * block until 6 * block, 6 * block until 7 * block),
            cursor.seekBlocks(5 * block + 192, size))
        assertEquals(6 * block until size, cursor.playbackWindow(5 * block + 192, size))
        assertEquals(2 * block until 4 * block, cursor.playbackWindow(block, size))
        assertTrue(cursor.playbackWindow(7 * block, size).isEmpty())
    }

    @Test fun cacheIsLruBoundedCopySafeAndDoesNotRetainFailures() {
        val workers = Executors.newFixedThreadPool(4)
        val cache = IsoChunkCache(2 * block.toInt(), workers)
        val calls = AtomicInteger()
        fun read(index: Int): ByteArray = cache.read(base + index * block, base + index * block + 9,
            base, base + 4 * block - 1, IsoReadSession()) { from, to, _ -> calls.incrementAndGet(); ByteArray((to - from + 1).toInt()) { 3 } }
        try {
            read(0)[0] = 99
            assertEquals(3.toByte(), read(0)[0])
            read(1); read(0); read(2)
            assertEquals(3, calls.get())
            assertTrue(cache.cachedBytes() <= 2 * block)
            read(1) // Block zero was touched most recently, so block one was evicted.
            assertEquals(4, calls.get())
            assertThrows(java.io.IOException::class.java) {
                cache.read(base + 4 * block, base + 4 * block, base + 4 * block, base + 5 * block - 1, IsoReadSession()) { _, _, _ -> throw java.io.IOException("origin failed") }
            }
            assertArrayEquals(byteArrayOf(8), cache.read(base + 4 * block, base + 4 * block, base + 4 * block, base + 5 * block - 1, IsoReadSession()) { from, to, _ -> ByteArray((to - from + 1).toInt()) { 8 } })
        } finally { cache.clear(); workers.shutdownNow() }
    }
}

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

    @Test fun blockedDiskWriteDoesNotSerializeFlightsOrPublishAfterEviction() {
        val writing = CountDownLatch(1)
        val proceed = CountDownLatch(1)
        val closed = CountDownLatch(2)
        val store = IsoBlockStore(16, 8) { file ->
            object : java.io.RandomAccessFile(file, "rw") {
                override fun write(bytes: ByteArray) {
                    if (bytes.first() == 1.toByte()) {
                        writing.countDown()
                        check(proceed.await(8, TimeUnit.SECONDS))
                    }
                    super.write(bytes)
                }
                override fun close() {
                    super.close()
                    closed.countDown()
                }
            }
        }
        val cache = IsoChunkCache(blocks = store)
        val pool = Executors.newFixedThreadPool(2)
        val session = IsoReadSession()
        val fetches = AtomicInteger()
        fun read(at: Long) = cache.read(at, at + 7, 0, 15, session, 8) { start, _, _ ->
            fetches.incrementAndGet()
            ByteArray(8) { (start + 1).toByte() }
        }
        try {
            val blocked = pool.submit<ByteArray> { read(0) }
            assertTrue(writing.await(3, TimeUnit.SECONDS))
            pool.submit {
                assertArrayEquals(ByteArray(8) { 9 }, read(8))
                assertArrayEquals(ByteArray(8) { 9 }, read(8))
                assertEquals(2, fetches.get())
                cache.evict()
            }.get(3, TimeUnit.SECONDS)
            proceed.countDown()
            assertArrayEquals(ByteArray(8) { 1 }, blocked.get(3, TimeUnit.SECONDS))
            assertEquals(0, cache.cachedBytes())
            assertTrue(closed.await(3, TimeUnit.SECONDS))
        } finally { proceed.countDown(); session.cancel(); cache.clear(); pool.shutdownNow() }
    }

    @Test fun playbackStopRetiresWindowOffTheCallerThreadAndKeepsOnlyStartupBytes() {
        val caches = IsoChunkCaches()
        val cleanup = java.util.concurrent.LinkedBlockingQueue<Runnable>()
        val session = IsoReadSession()
        val url = "https://example.org/disc.iso"
        caches.configure(java.io.File(System.getProperty("java.io.tmpdir")), IsoDiscPolicy.Conservative) { cleanup.add(it) }
        val cache = caches.acquire(url, session, 16)
        try {
            val bytes = cache.read(0, 15, 0, 15, session, 8) { from, _, _ -> ByteArray(8) { from.toByte() } }
            assertEquals(16, bytes.size)
            assertEquals(16, cache.cachedBytes())
            caches.stopPlayback(url, 16)
            assertEquals(8, cache.cachedBytes())
            assertEquals(1, cleanup.size)
            cleanup.remove().run()
            assertEquals(0.toByte(), cache.read(0, 0, 0, 15, session, 8) { _, _, _ -> error("lost startup") }.single())
        } finally {
            session.cancel()
            caches.clear()
            cleanup.forEach { it.run() }
        }
    }

    @Test fun concurrentReadersHaveIndependentCursorsAndRetiredSlotCannotReplaceNewData() {
        val store = IsoBlockStore(4096, 4096)
        val cache = IsoChunkCache(blocks = store)
        val key = IsoBlockKey(cache, 0, 4095)
        val pool = Executors.newFixedThreadPool(6)
        val data = ByteArray(4096) { (it % 251).toByte() }
        try {
            store.write(key, store.epoch(), ByteArray(4096)) { commit ->
                cache.clear()
                store.write(key, store.epoch(), data) { it() }
                commit()
            }
            (0..5).map { worker ->
                pool.submit {
                    repeat(100) {
                        val offset = worker * 600 + it
                        val copy = ByteArray(519)
                        assertTrue(store.copy(key, offset, copy, 7, 512))
                        assertArrayEquals(data.copyOfRange(offset, offset + 512), copy.copyOfRange(7, 519))
                    }
                }
            }.forEach { it.get(5, TimeUnit.SECONDS) }
        } finally { cache.clear(); pool.shutdownNow() }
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

    @Test fun allDiscsShareBoundedDiskSlotsAndTrimDuringAFetchPreventsReadmission() {
        val caches = IsoChunkCaches()
        val session = IsoReadSession()
        val discs = listOf("a", "b").map { caches.acquire("https://origin/$it", session) }
        try {
            val slots = IsoChunkCache.CACHE_BYTES / IsoChunkCache.BLOCK_BYTES
            repeat(slots + 4) { i ->
                val start = i * 1024L
                discs[i % 2].read(start, start, 0, (slots + 4) * 1024L - 1, session, blockBytes = 1024) { _, _, _ -> ByteArray(1024) }
            }
            assertEquals(slots * 1024, discs.sumOf { it.cachedBytes() })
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
            // Seven simultaneous requests compete for the real pool of six block arrays.
            val pending = cache.prefetch(listOf(block until 8 * block), size, warm, priority = true, fetch = ::fetch)
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            for (client in listOf(audio, video))
                cache.requestHlsSegment(file, 2 * block, 4 * block, size, client, seek = false, fetch = ::fetch)
            assertTrue(cache.prefetchHls(file, 10 * block, size, warm, false, ::fetch).isEmpty())
            release.countDown()
            pending.forEach { it.get(10, TimeUnit.SECONDS) }
            for (i in 1..7) assertEquals(i.toByte(), readFromDisk(i))
            video.cancel()
            // Change the retention window, then fill all shared disk slots from another source.
            cache.requestHlsSegment(file, 15 * block, 16 * block, size, warm, seek = true, fetch = ::fetch)
            assertEquals(15.toByte(), readFromDisk(15))
            val pressure = IsoChunkCache.CACHE_BYTES / IsoChunkCache.BLOCK_BYTES + 4
            repeat(pressure) { i ->
                other.read(i.toLong(), i.toLong(), 0, pressure - 1L, warm, blockBytes = 1) { _, _, _ -> byteArrayOf(42) }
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

    @Test fun discPolicyUsesTitleHeightBeforeSizeAndRespectsDeviceLimits() {
        val phone = IsoDiscPolicy(512L shl 20, lowRam = false, television = false)
        val large = 77_700_000_000L
        assertEquals(16 shl 20, phone.blockBytes(large, 0))
        assertEquals(16 shl 20, phone.blockBytes(40_000_000_000L, 2160))
        assertEquals(8 shl 20, phone.blockBytes(large, 1080))
        assertEquals(8 shl 20, phone.blockBytes(40_000_000_000L, 0))
        assertEquals(8 shl 20, IsoDiscPolicy(384L shl 20, false, false).blockBytes(large, 2160))
        for (device in listOf(IsoDiscPolicy(512L shl 20, false, true), IsoDiscPolicy(512L shl 20, true, false),
            IsoDiscPolicy(256L shl 20, false, false))) {
            assertEquals(8 shl 20, device.blockBytes(large, 2160))
            assertEquals(5, device.windowBlocks)
        }
        assertEquals(4 shl 20, IsoChunkCache.BLOCK_BYTES)
        assertEquals(2 shl 20, IsoChunkCache.METADATA_BLOCK_BYTES)
    }

    @Test fun uhdRefillsSixLanesBeforeCursorMovesAndServesFullSizedCacheHits() {
        val bytes = 16L shl 20
        val size = bytes * 50
        val file = IsoVirtualFile(listOf(bytes to size - bytes), true)
        val url = "https://media.test/uhd.iso"
        val viewer = IsoReadSession(cancelOrphanedReads = true)
        val caches = IsoChunkCaches(IsoDiscPolicy(512L shl 20, false, false))
        val cache = caches.acquire(url, viewer, size)
        val six = CountDownLatch(6)
        val seventh = CountDownLatch(1)
        val releaseOne = CountDownLatch(1)
        val releaseRest = CountDownLatch(1)
        val ranges = java.util.concurrent.ConcurrentLinkedQueue<Long>()
        val active = AtomicInteger()
        val peak = AtomicInteger()
        fun warm(start: Long) = cache.prefetchPlayback(file, start, size, viewer, start == 0L, 2160) { from, to, owner ->
            IsoRangeReader.readFully(url, from, to, session = owner, playbackWindow = true, open = { a, b ->
                assertEquals("one GET per UHD block", bytes, b - a + 1)
                val index = a / bytes
                ranges.add(index)
                peak.accumulateAndGet(active.incrementAndGet(), ::maxOf)
                six.countDown()
                if (index == 7L) seventh.countDown()
                check((if (index == 2L) releaseOne else releaseRest).await(10, TimeUnit.SECONDS))
                object : java.net.HttpURLConnection(java.net.URL(url)) {
                    override fun getResponseCode() = 206
                    override fun getHeaderField(name: String) = if (name == "Content-Range") "bytes $a-$b/$size" else null
                    override fun getInputStream() = object : java.io.InputStream() {
                        override fun read(): Int = error("expected buffered reads")
                        override fun read(data: ByteArray, offset: Int, length: Int): Int {
                            data.fill(index.toByte(), offset, offset + length)
                            return length
                        }
                    }
                    override fun disconnect() { active.decrementAndGet() }
                    override fun connect() {}
                    override fun usingProxy() = false
                }
            })
        }
        try {
            val initial = warm(0)
            assertTrue(six.await(5, TimeUnit.SECONDS))
            assertEquals((1L..6L).toList(), ranges.sorted())
            releaseOne.countDown()
            assertTrue("seventh GET must start with five still blocked", seventh.await(5, TimeUnit.SECONDS))
            assertEquals(6, active.get())
            releaseRest.countDown()
            initial.forEach { it.get(10, TimeUnit.SECONDS) }
            assertEquals((1L..12L).toList(), ranges.sorted())
            assertEquals(12 * bytes, cache.cachedBytes().toLong())
            assertArrayEquals(byteArrayOf(1, 2), cache.read(2 * bytes - 1, 2 * bytes, 0, size - 1, viewer) {
                _, _, _ -> error("demand missed its UHD block")
            })
            assertTrue(warm(0).isEmpty())
            warm((bytes / 192 + 1) * 188).forEach { it.get(5, TimeUnit.SECONDS) }
            assertEquals((1L..13L).toList(), ranges.sorted())
            assertNull(caches.peek(url, size, bytes, bytes))
            assertArrayEquals(byteArrayOf(2), caches.peek(url, size, 2 * bytes, 2 * bytes))
            assertEquals(6, peak.get())
        } finally {
            releaseOne.countDown()
            releaseRest.countDown()
            viewer.cancel()
            caches.clear()
        }
    }

    @Test fun bluRayHlsDemuxSharesThePhysicalWindowAcrossSegmentSockets() {
        val id = "uhd-hls-test"
        val bytes = 16L shl 20
        val size = 30 * bytes
        val file = IsoVirtualFile(listOf(bytes to size - bytes), true)
        val cache = IsoChunkCache(policy = IsoDiscPolicy(512L shl 20, false, false))
        val registry = ArchiveProxyStreams.registry
        registry.resume()
        registry.resumePlayback(id)
        val requests = java.util.concurrent.ConcurrentLinkedQueue<Long>()
        val started = CountDownLatch(6)
        val stopped = CountDownLatch(6)
        val demux = IsoReadSession()
        fun fetch(from: Long, to: Long, owner: IsoReadSession): ByteArray {
            requests.add(from)
            owner.onCancel { stopped.countDown() }
            val buffer = owner.blockBuffer((to - from + 1).toInt())
            buffer[0] = 42
            owner.publishPrefix!!(buffer, 1)
            started.countDown()
            owner.awaitRetry(30_000)
            error("unfinished segment prefetch outlived playback")
        }
        try {
            assertNull(IsoChunkCache().discHlsBytes(file, 2160))
            cache.prefetchDiscHls(id, file, 0, size, 2160, false, ::fetch)
            assertTrue(started.await(5, TimeUnit.SECONDS))
            val width = checkNotNull(cache.discHlsBytes(file, 2160))
            assertEquals(bytes, width.toLong())
            assertArrayEquals(byteArrayOf(42), cache.read(bytes, bytes, 0, size - 1, demux, width) {
                _, _, _ -> error("demux opened a duplicate range")
            })
            demux.cancel()
            cache.prefetchDiscHls(id, file, 188, size, 2160, false, ::fetch)
            assertEquals(6L, stopped.count)
            registry.cancelStream(id, "player stopped", stopPlayback = true)
            assertEquals(0L, stopped.count)
            assertEquals((1L..6L).map { it * bytes }, requests.sorted())
        } finally {
            demux.cancel()
            cache.clear()
            registry.resumePlayback(id)
        }
    }

    @Test fun seekAndStopCancelInFlightAndQueuedDiscRanges() {
        val bytes = 16L shl 20
        val size = 80 * bytes
        val file = IsoVirtualFile(listOf(bytes to size - bytes), true)
        val cache = IsoChunkCache(policy = IsoDiscPolicy(512L shl 20, false, false))
        val player = IsoReadSession(cancelOrphanedReads = true)
        val first = CountDownLatch(6)
        val destination = CountDownLatch(6)
        val stopped = CountDownLatch(6)
        val sought = CountDownLatch(6)
        fun start(at: Long) = cache.prefetchPlayback(file, at, size, player, true, 2160) { from, _, owner ->
            val old = from < 20 * bytes
            owner.onCancel { (if (old) sought else stopped).countDown() }
            (if (old) first else destination).countDown()
            owner.awaitRetry(30_000)
            error("stale flight did not cancel")
        }
        try {
            val previous = start(0)
            assertTrue(first.await(5, TimeUnit.SECONDS))
            val current = start(32 * bytes)
            assertEquals(0L, sought.count)
            assertTrue(previous.all { it.isDone })
            assertTrue(destination.await(5, TimeUnit.SECONDS))
            player.cancel("player stopped")
            assertEquals(0L, stopped.count)
            assertTrue(current.all { it.isDone })
            assertEquals(0, cache.cachedBytes())
        } finally { player.cancel(); cache.clear() }
    }

    @Test fun slidingPlaybackWindowFetchesOnlyNewPhysicalBlocksAcrossExtents() {
        val discBlock = IsoChunkCache.DISC_BLOCK_BYTES.toLong()
        val caches = IsoChunkCaches()
        val session = IsoReadSession()
        val size = 24 * discBlock
        val url = "https://media.test/disc.iso"
        val cache = caches.acquire(url, session, size)
        val file = IsoVirtualFile(listOf(2 * discBlock to discBlock, 10 * discBlock to 10 * discBlock), true)
        val requests = java.util.concurrent.ConcurrentLinkedQueue<Long>()
        fun warm(start: Long) {
            cache.prefetchPlayback(file, start, size, session, seek = start == 0L) { from, to, owner ->
                assertEquals(8L * 1024 * 1024, to - from + 1)
                requests.add(from / discBlock)
                owner.blockBuffer(discBlock.toInt()).apply { this[0] = (from / discBlock).toByte() }
            }.forEach { it.get(5, TimeUnit.SECONDS) }
        }
        try {
            warm(0)
            assertEquals(listOf(2L, 10L, 11L, 12L, 13L), requests.sorted())
            assertEquals(40L * 1024 * 1024, cache.cachedBytes().toLong())
            for (i in 1L..8L) {
                warm((i * discBlock / 192 + 1) * 188)
                val consumed = if (i == 1L) 2L else 8 + i
                val head = 9 + i
                assertNull("consumed block $consumed", caches.peek(url, size, consumed * discBlock, consumed * discBlock))
                assertEquals(head.toByte(), caches.peek(url, size, head * discBlock, head * discBlock)!!.single())
                assertEquals(head.toByte(), cache.read(head * discBlock, head * discBlock, 0, size - 1, session) {
                    _, _, _ -> error("demand must share the 8 MiB flight")
                }.single())
                assertTrue(cache.cachedBytes() <= 48 * 1024 * 1024)
            }
            assertEquals(requests.distinct().size, requests.size)
        } finally { session.cancel(); caches.clear() }
    }

    @Test fun overlappingBluRaySourcesShareFiveFetchLeasesAndSixCommittedSlots() {
        val block = IsoChunkCache.DISC_BLOCK_BYTES.toLong()
        val size = 12 * block
        val file = IsoVirtualFile(listOf(block to size - block), true)
        val caches = IsoChunkCaches()
        val sessions = List(2) { IsoReadSession() }
        val discs = sessions.mapIndexed { i, session -> caches.acquire("https://media.test/$i.iso", session, size) }
        val entered = CountDownLatch(5)
        val sixth = CountDownLatch(1)
        val release = CountDownLatch(1)
        val active = AtomicInteger()
        val peak = AtomicInteger()
        fun load(i: Int) = discs[i].prefetchPlayback(file, 188, size, sessions[i], seek = true) { from, to, owner ->
            val count = active.incrementAndGet()
            peak.accumulateAndGet(count, ::maxOf)
            try {
                val bytes = owner.blockBuffer((to - from + 1).toInt())
                if (count > 5) sixth.countDown()
                entered.countDown()
                check(release.await(5, TimeUnit.SECONDS))
                bytes
            } finally { active.decrementAndGet() }
        }
        try {
            val first = load(0)
            assertTrue(entered.await(3, TimeUnit.SECONDS))
            val second = load(1)
            assertFalse(sixth.await(150, TimeUnit.MILLISECONDS))
            release.countDown()
            (first + second).forEach { it.get(5, TimeUnit.SECONDS) }
            assertEquals(5, peak.get())
            assertEquals(48L * 1024 * 1024, discs.sumOf { it.cachedBytes().toLong() })
        } finally {
            release.countDown()
            sessions.forEach { it.cancel() }
            caches.clear()
        }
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

    @Test fun seekAfterLastReaderClosesAttachesToTheOriginalRequest() = reconnect(false)

    @Test fun externalDiscSocketAbortAllowsReplacementRangeToJoinTheFlight() = reconnect(true)

    private fun reconnect(external: Boolean) {
        val bytes = if (external) IsoChunkCache.DISC_BLOCK_BYTES else block.toInt()
        fun socket() = IsoReadSession(cancelOrphanedReads = external, allowRangeReconnect = external)
        val workers = Executors.newSingleThreadExecutor()
        val consumers = Executors.newCachedThreadPool()
        val cache = IsoChunkCache(executor = workers)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val session = socket()
        val calls = AtomicInteger()
        fun read(reader: IsoReadSession) = consumers.submit<ByteArray> {
            cache.read(base, base + 1, base, base + bytes - 1, reader, bytes) { from, to, owner ->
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
            val next = read(socket())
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

    @Test fun stoppingDvdPlaybackWakesDetachedRangeRetriesAndPreservesAnotherReader() {
        val caches = IsoChunkCaches()
        val url = "https://media.test/dvd.iso"
        val player = "http://localhost/hls/retrying/dvd.m3u8"
        val size = 2 * block
        val owner = IsoReadSession()
        val other = IsoReadSession()
        val cache = caches.acquire(url, owner, size)
        val waiting = CountDownLatch(1)
        val stopped = CountDownLatch(1)
        val otherWaiting = CountDownLatch(1)
        val othersReady = CountDownLatch(1)
        val attempts = AtomicInteger()
        ArchiveProxyStreams.prepare(player)
        val lease = ArchiveProxyStreams.registry.register("retrying", false, true, owner::cancel)
        try {
            cache.prefetch(listOf(0L until block), size, owner) { from, to, flight ->
                try {
                    IsoRangeReader.readFully(url, from, to, open = { _, _ ->
                        attempts.incrementAndGet()
                        throw java.net.UnknownHostException("EAI_AGAIN")
                    }, pause = { waiting.countDown(); flight.awaitRetry(30_000) }, session = flight)
                } finally { stopped.countDown() }
            }
            val shared = cache.prefetch(listOf(block until size), size, other) { from, to, flight ->
                otherWaiting.countDown()
                othersReady.await()
                flight.checkActive()
                flight.blockBuffer((to - from + 1).toInt())
            }
            assertTrue(waiting.await(3, TimeUnit.SECONDS))
            assertTrue(otherWaiting.await(3, TimeUnit.SECONDS))
            val oldView = requireNotNull(ArchiveProxyStreams.bindPlayer(player) { caches.stopPlayback(url, size) })
            val currentView = requireNotNull(ArchiveProxyStreams.bindPlayer(player) { caches.stopPlayback(url, size) })
            oldView.close()
            assertTrue(ArchiveProxyStreams.hasActivePlayback())
            assertFalse(owner.isCancelled)
            currentView.close()
            assertFalse(ArchiveProxyStreams.hasActivePlayback())
            assertTrue(stopped.await(500, TimeUnit.MILLISECONDS))
            assertEquals(1, attempts.get())
            assertThrows(java.io.InterruptedIOException::class.java) {
                ArchiveProxyStreams.registry.register("retrying", false, true) { }
            }
            val restoredView = requireNotNull(ArchiveProxyStreams.bindPlayer(player) { })
            ArchiveProxyStreams.registry.register("retrying", false, true) { }.close()
            ArchiveProxyStreams.stop(player)
            assertNull(ArchiveProxyStreams.bindPlayer(player) { })
            restoredView.close()
            othersReady.countDown()
            assertEquals(block.toInt(), shared.single().get(3, TimeUnit.SECONDS))
        } finally {
            othersReady.countDown()
            lease.close()
            ArchiveProxyStreams.stop(player)
            owner.cancel()
            other.cancel()
            caches.clear()
        }
    }

    @Test fun lastReaderDetachingAfterStopCancelsItsBackoffImmediately() {
        val cache = IsoChunkCache()
        val session = IsoReadSession()
        val executor = java.util.concurrent.Executors.newSingleThreadExecutor()
        val waiting = CountDownLatch(1)
        val cancelled = CountDownLatch(1)
        try {
            executor.submit {
                cache.read(0, 1, 0, block - 1, session) { _, _, flight ->
                    waiting.countDown()
                    try { flight.awaitRetry(30_000); error("retry survived stop") }
                    finally { cancelled.countDown() }
                }
            }
            assertTrue(waiting.await(3, TimeUnit.SECONDS))
            cache.cancelOrphans()
            assertEquals(1, cache.activeReaders())
            session.cancel("player stopped")
            assertTrue(cancelled.await(500, TimeUnit.MILLISECONDS))
        } finally { session.cancel(); cache.clear(); executor.shutdownNow() }
    }

    @Test fun standaloneM2tsUsesAllSixOriginLanesAtThePlaybackPosition() {
        val cache = IsoChunkCache()
        val client = IsoReadSession()
        val release = CountDownLatch(1)
        val started = CountDownLatch(6)
        val size = 100 * block
        val file = IsoVirtualFile(listOf(0L to size), true)
        val offset = 8 * block / 192 * 188 + 188
        val starts = java.util.concurrent.ConcurrentSkipListSet<Long>()
        try {
            val work = cache.prefetchPlayback(file, offset, size, client, seek = true) { from, to, owner ->
                IsoRangeReader.readFully("https://media.test/movie.m2ts", from, to, open = { first, _ ->
                    starts.add(first)
                    started.countDown()
                    release.await()
                    throw java.io.IOException("end fixture")
                }, session = owner, playbackWindow = true)
            }
            assertTrue(work.size * block <= 24L * 1024 * 1024)
            assertEquals(6, work.size)
            assertTrue(started.await(3, TimeUnit.SECONDS))
            assertEquals((8L..13L).map { it * block }, starts.toList())
        } finally { release.countDown(); client.cancel(); cache.clear() }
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

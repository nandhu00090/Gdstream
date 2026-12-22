package com.gdstream

import java.io.EOFException
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.util.concurrent.Executor

// Keep the six network workers below Media3's audio priority. Scope the
// adjustment to playback work so pooled threads never promote later probes.
internal object DiscScheduling {
    private const val PRIORITY = -2

    fun promote(): Int? = try {
        val current = android.os.Process.getThreadPriority(android.os.Process.myTid())
        if (current <= PRIORITY) null else {
            android.os.Process.setThreadPriority(PRIORITY)
            current
        }
    } catch (_: RuntimeException) { null } catch (_: LinkageError) { null }

    inline fun <T> playback(enabled: Boolean, block: () -> T): T {
        val previous = if (enabled) promote() else null
        try {
            return block()
        } finally {
            if (previous != null) try {
                android.os.Process.setThreadPriority(previous)
            } catch (_: RuntimeException) { /* Vendor priority restrictions. */ }
        }
    }
}

/** Only the six active transfers hold arrays. Completed lookahead lives on disk. */
internal class IsoDiscPolicy(heapMax: Long, lowRam: Boolean, television: Boolean) {
    val constrained = lowRam || television || heapMax <= (256L shl 20)
    val maxBlockBytes = if (!constrained && heapMax >= (512L shl 20)) IsoChunkCache.UHD_BLOCK_BYTES
        else IsoChunkCache.DISC_BLOCK_BYTES
    val windowBlocks = if (constrained) IsoChunkCache.DISC_LANES else 2 * IsoRangeReader.PLAYBACK_LANES

    fun blockBytes(titleBytes: Long, videoHeight: Int): Int {
        // A known 1080p title stays at 8 MiB even on a very large disc.
        val uhd = videoHeight >= 2160 || videoHeight == 0 && titleBytes >= 50_000_000_000L
        return if (uhd) maxBlockBytes else IsoChunkCache.DISC_BLOCK_BYTES
    }

    fun store() = IsoBlockStore(maxBlockBytes * maxOf(IsoRangeReader.PLAYBACK_LANES, windowBlocks), maxBlockBytes)

    companion object {
        val Conservative = IsoDiscPolicy(0L, lowRam = true, television = false)
    }
}

/** Keep the current source warm. Two recently closed sources keep only their startup block. */
internal class IsoChunkCaches(private var policy: IsoDiscPolicy = IsoDiscPolicy.Conservative) {
    private val store = IsoBlockStore()
    private var discStore = policy.store()
    @Synchronized fun configure(directory: File, device: IsoDiscPolicy, cleanup: Executor? = null) {
        // A React context can be recreated while a player is still using the shared ring.
        if (discs.isEmpty()) {
            policy = device
            discStore = policy.store()
        }
        store.directory = directory
        discStore.directory = directory
        store.cleanup = cleanup
        discStore.cleanup = cleanup
    }
    private data class Source(val url: String, val size: Long)
    private class Disc(val chunks: IsoChunkCache, var readers: Int = 0)
    private val discs = LinkedHashMap<Source, Disc>(4, 0.75f, true)
    private var latest: Source? = null

    @Synchronized
    fun acquire(url: String, session: IsoReadSession, size: Long = 0): IsoChunkCache {
        session.checkActive()
        val source = Source(canonicalIsoSourceUrl(url), size)
        val disc = discs.getOrPut(source) { Disc(IsoChunkCache(blocks = store, policy = policy, discBlocks = discStore)) }
        val changed = latest != source
        latest = source
        disc.readers++
        if (changed) trimIdle()
        session.onCancel {
            synchronized(this) {
                disc.readers--
                if (disc.readers == 0 && source != latest) trimIdle()
            }
        }
        return disc.chunks
    }

    /** Speculative thumbnails may only copy committed bytes. A miss starts no flight or lookahead. */
    fun peek(url: String, size: Long, from: Long, to: Long): ByteArray? {
        val owner = synchronized(this) { discs[Source(canonicalIsoSourceUrl(url), size)]?.chunks } ?: return null
        val bytes = ByteArray(Math.toIntExact(to - from + 1))
        var pos = from
        while (pos <= to) {
            val start = pos / IsoChunkCache.BLOCK_BYTES * IsoChunkCache.BLOCK_BYTES
            val end = minOf(size, start + IsoChunkCache.BLOCK_BYTES) - 1
            if (end < pos) return null
            val count = (minOf(to, end) - pos + 1).toInt()
            fun copyDisc(width: Int): Boolean {
                val aligned = pos / width * width
                val key = IsoBlockKey(owner, aligned, minOf(size, aligned + width) - 1, width)
                return discStore.copy(key, (pos - aligned).toInt(), bytes, (pos - from).toInt(), count)
            }
            if (!store.copy(IsoBlockKey(owner, start, end), (pos - start).toInt(), bytes, (pos - from).toInt(), count) &&
                !copyDisc(IsoChunkCache.DISC_BLOCK_BYTES) && !copyDisc(IsoChunkCache.UHD_BLOCK_BYTES)) return null
            pos += count
        }
        return bytes
    }

    private fun trimIdle() {
        val idle = discs.entries.filter { it.key != latest && it.value.readers == 0 }
        idle.dropLast(2).forEach { discs.remove(it.key)?.chunks?.clear() }
        idle.takeLast(2).forEach { it.value.chunks.retainStartupBlock() }
    }

    fun stopPlayback(url: String, size: Long) {
        val cache = synchronized(this) { discs[Source(canonicalIsoSourceUrl(url), size)]?.chunks }
        cache?.cancelOrphans()
        // Retain startup data for a quick reopen, not the whole UHD window.
        cache?.retainStartupBlock()
        IsoFetchBuffers.trim()
    }

    @Synchronized
    fun evict() {
        store.evict()
        discStore.evict()
        IsoFetchBuffers.trim()
    }

    @Synchronized
    fun clear() {
        discs.values.forEach { it.chunks.clear() }
        store.evict()
        discStore.evict()
        IsoFetchBuffers.trim()
        discs.clear()
        latest = null
    }
}

internal data class IsoBlockKey(val owner: IsoChunkCache, val start: Long, val end: Long, val discBytes: Int = 0)

/** A disk ring shared by all sources using this block size. Only the requested slice crosses the
 * heap on a hit. The unlinked file disappears even if Android kills the process. */
internal class IsoBlockStore(private val maxBytes: Int = IsoChunkCache.CACHE_BYTES,
                             private val slotBytes: Int = IsoChunkCache.BLOCK_BYTES,
                             private val open: (File) -> RandomAccessFile = { RandomAccessFile(it, "rw") }) {
    @Volatile var directory: File? = null
    @Volatile var cleanup: Executor? = null
    private val capacity = (maxBytes / slotBytes).coerceAtLeast(1)
    // One unlinked file per reusable slot. A cancelled channel operation must never
    // close the other five workers' files. Readers lease a slot until their copy ends.
    private class Slot {
        var disk: RandomAccessFile? = null
        var users = 0
        var retired = false
        var owner: IsoChunkCache? = null
        fun close() {
            try { disk?.close() } catch (_: java.io.IOException) { }
            disk = null
        }
    }
    private val slots = mutableListOf<Slot>()
    private val cached = LinkedHashMap<IsoBlockKey, Slot>(capacity, .75f, true)
    private val pins = HashMap<IsoBlockKey, Int>()
    private var generation = 0L

    @Synchronized fun epoch() = generation
    @Synchronized fun contains(key: IsoBlockKey) = cached.containsKey(key)
    @Synchronized fun protect(keys: Set<IsoBlockKey>, session: IsoReadSession) {
        // Keep a writable slot even if many clients seek to unrelated parts of the disc.
        val held = ArrayList<IsoBlockKey>(keys.size)
        for (key in keys) {
            val count = pins[key]
            if (count == null && pins.size >= capacity - 1) continue
            pins[key] = (count ?: 0) + 1
            held.add(key)
        }
        session.onCancel {
            synchronized(this) {
                for (key in held) {
                    val remaining = pins.getValue(key) - 1
                    if (remaining == 0) pins.remove(key) else pins[key] = remaining
                }
            }
        }
    }
    @Synchronized fun pinned(key: IsoBlockKey) = key in pins
    @Synchronized fun hasDemand() = pins.isNotEmpty()
    @Synchronized private fun reserve(key: IsoBlockKey, epoch: Long): Slot? {
        if (epoch != generation || key in cached.keys) return null
        val slot = slots.firstOrNull { it.users == 0 && it !in cached.values } ?: if (slots.size < capacity) {
            Slot().also { slots.add(it) }
        } else {
            val idle = cached.entries.filter { it.value.users == 0 && it.key !in pins }
            val victim = idle.firstOrNull { it.key !in it.key.owner.playbackBlocks && it.key.start != 0L }
                ?: idle.firstOrNull { it.key.start != 0L } ?: idle.firstOrNull() ?: return null
            checkNotNull(cached.remove(victim.key))
        }
        slot.owner = key.owner
        slot.users++
        return slot
    }

    private fun release(slot: Slot) {
        if (synchronized(this) { --slot.users == 0 && slot.retired }) slot.close()
    }

    // The caller serializes only publication with seek/cancellation, never the file write.
    fun write(key: IsoBlockKey, epoch: Long, data: ByteArray, publish: (() -> Unit) -> Unit) {
        if (data.size > minOf(maxBytes, slotBytes)) return
        val slot = reserve(key, epoch) ?: return
        try {
            val disk = slot.disk?.takeIf { it.channel.isOpen } ?: run {
                directory?.mkdirs()
                val path = File.createTempFile("blocks-", ".tmp", directory)
                try { open(path).also { slot.disk = it } }
                finally { if (!path.delete()) throw java.io.IOException("Cannot unlink ISO cache") }
            }
            disk.seek(0)
            disk.write(data)
            publish {
                synchronized(this) {
                    if (!slot.retired && generation == epoch) cached[key] = slot
                }
            }
        } catch (error: java.io.IOException) {
            slot.close()
            // Active readers still receive the downloaded bytes on a storage failure.
            DebugLogger.log("ISO_CACHE_WRITE", error.toString())
        } finally {
            release(slot)
        }
    }

    fun copy(key: IsoBlockKey, offset: Int, dest: ByteArray, at: Int, count: Int): Boolean {
        val slot = synchronized(this) { cached[key]?.also { it.users++ } } ?: return false
        return try {
            val channel = checkNotNull(slot.disk).channel
            val target = ByteBuffer.wrap(dest, at, count)
            while (target.hasRemaining()) {
                if (channel.read(target, offset.toLong() + target.position() - at) <= 0) throw EOFException()
            }
            true
        } catch (_: java.io.IOException) {
            synchronized(this) { cached.remove(key, slot) }
            false
        } finally {
            release(slot)
        }
    }

    @Synchronized fun bytes(owner: IsoChunkCache) = cached.keys.sumOf { if (it.owner === owner) (it.end - it.start + 1).toInt() else 0 }
    private fun retireSlots(owner: IsoChunkCache? = null): List<Slot> {
        val retired = slots.filter { owner == null || it.owner === owner && it !in cached.values }
        retired.forEach { it.retired = true }
        slots.removeAll(retired.toSet())
        return retired.filter { it.users == 0 }
    }

    // Android can trim or stop a stream on the UI thread. Detach synchronously
    // and close only the retired, idle handles on the proxy's I/O executor.
    private fun closeIdle(retired: List<Slot>) {
        if (retired.isEmpty()) return
        val close = Runnable { retired.forEach { it.close() } }
        cleanup?.execute(close) ?: close.run()
    }

    fun remove(owner: IsoChunkCache, keepStartup: Boolean = false) {
        val retired = synchronized(this) {
            cached.keys.removeAll { it.owner === owner && (!keepStartup || it.start != 0L) }
            retireSlots(owner)
        }
        closeIdle(retired)
    }
    @Synchronized fun discard(keys: Set<IsoBlockKey>) {
        for (key in keys) if (key !in pins) cached.remove(key)
    }
    fun evict() {
        val retired = synchronized(this) {
            generation++
            cached.clear()
            retireSlots()
        }
        closeIdle(retired)
    }
}

/** Six leases cover downloading AND copying a completed flight to its last demand reader.
 * Reuse full-sized upstream arrays between requests. Futures never retain block payloads. */
private object IsoFetchBuffers {
    private val slots = java.util.concurrent.Semaphore(IsoRangeReader.PLAYBACK_LANES, true)
    private var spare: ByteArray? = null
    // Only constrained devices retain the five-lane limit.
    private val discSlots = java.util.concurrent.Semaphore(IsoChunkCache.DISC_LANES, true)
    fun acquire(constrainedDisc: Boolean) {
        if (constrainedDisc) discSlots.acquire()
        try { slots.acquire() } catch (interrupted: InterruptedException) {
            if (constrainedDisc) discSlots.release()
            throw interrupted
        }
    }
    fun buffer(size: Int): ByteArray {
        val reused = synchronized(this) { spare.also { spare = null } }
        return if (reused?.size == size) reused else ByteArray(size)
    }
    @Synchronized fun release(bytes: ByteArray?, constrainedDisc: Boolean) {
        if (bytes != null && bytes.size >= IsoChunkCache.BLOCK_BYTES && spare == null) spare = bytes
        if (constrainedDisc) discSlots.release()
        slots.release()
    }
    @Synchronized fun trim() { spare = null }
}

/** Physical blocks are immutable here: packet rewriting happens on each caller's copy. */
internal class IsoChunkCache(
    maxBytes: Int = CACHE_BYTES,
    private val executor: java.util.concurrent.ExecutorService = sharedExecutor,
    private val blocks: IsoBlockStore = IsoBlockStore(maxBytes),
    private val policy: IsoDiscPolicy = IsoDiscPolicy.Conservative,
    private val discBlocks: IsoBlockStore = policy.store()
) {
    companion object {
        const val CACHE_BYTES = 256 * 1024 * 1024
        const val HLS_TRAILING_BYTES = 64L * 1024 * 1024
        // Metadata, standalone M2TS and HLS retain their existing block geometry.
        const val BLOCK_BYTES = 4 * 1024 * 1024
        const val DISC_BLOCK_BYTES = 8 * 1024 * 1024
        const val DISC_LANES = 5
        const val UHD_BLOCK_BYTES = 16 * 1024 * 1024
        const val HLS_AHEAD_BYTES = IsoRangeReader.PLAYBACK_LANES * BLOCK_BYTES.toLong()
        const val METADATA_BLOCK_BYTES = 2 * 1024 * 1024
        private val orphanTimer = java.util.concurrent.Executors.newSingleThreadScheduledExecutor { task ->
            Thread(task, "ISOIdleRange").apply { isDaemon = true }
        }
        private val warmWorkers = java.util.concurrent.Executors.newFixedThreadPool(IsoRangeReader.MAX_CONCURRENT_READS) { task ->
            Thread(task, "ISOReadAhead").apply { isDaemon = true }
        }
        private val sharedExecutor = java.util.concurrent.Executors.newFixedThreadPool(IsoRangeReader.PLAYBACK_LANES) { task ->
            Thread(task, "ISOChunkFetch").apply { isDaemon = true }
        }
    }
    private fun key(start: Long, end: Long, blockBytes: Int) = IsoBlockKey(this, start, end, if (blockBytes >= DISC_BLOCK_BYTES) blockBytes else 0)

    private fun storeFor(key: IsoBlockKey) = if (key.discBytes != 0) discBlocks else blocks

    /** Share the exact probe window with other inspections and playback of the same source. */
    fun readProbe(start: Long, end: Long, session: IsoReadSession, fetch: (Long, Long, IsoReadSession) -> ByteArray) =
        read(start, end, start, end, session, BLOCK_BYTES, fetch)
    private class Flight(val constrainedDisc: Boolean) {
        val progress = Object()
        var buffer: ByteArray? = null
        @Volatile var available = 0
        val owner = IsoReadSession { data, count ->
            synchronized(progress) {
                buffer = data
                available = count
                progress.notifyAll()
            }
        }
        val result = java.util.concurrent.CompletableFuture<Int>()
        lateinit var task: java.util.concurrent.FutureTask<Int>
        var readers = 0
        var finished = false
        var cacheable = true
        var leased = false
        var pooled: ByteArray? = null
        var idleGeneration = 0L
        val warmers = HashMap<IsoReadSession, AutoCloseable>()
        var scheduled = false
        var foreground = false
        var stopWhenUnused = false
        var retireAfterDemand = false
        var discSeek = false
        fun abort(reason: String) {
            owner.cancel(reason)
            task.cancel(true)
        }
    }
    private val lock = Any()
    private val flights = HashMap<IsoBlockKey, Flight>()
    private val discWindows = HashMap<IsoReadSession, Set<IsoBlockKey>>()
    private var window = emptyList<LongRange>()

    @Volatile internal var playbackBlocks: Set<IsoBlockKey> = emptySet()
        private set

    fun prefetchPlayback(file: IsoVirtualFile, start: Long, sourceSize: Long, session: IsoReadSession,
                         seek: Boolean, videoHeight: Int = 0,
                         fetch: (Long, Long, IsoReadSession) -> ByteArray): List<java.util.concurrent.Future<Int>> {
        // Standalone BDAV maps the entire source. A Blu-ray playlist maps extents inside the ISO.
        val disc = file.rawSize != sourceSize
        val windowBlocks = if (disc) policy.windowBlocks else IsoRangeReader.PLAYBACK_LANES
        val bytes = if (disc) policy.blockBytes(file.rawSize, videoHeight) else BLOCK_BYTES
        val ahead = minOf(file.size - start, windowBlocks.toLong() * bytes).toInt()
        return prefetchBlocks(file.mappedRanges(start, ahead), sourceSize, session, priority = seek,
            discSeek = seek, fetch = fetch, playback = true, blockBytes = bytes)
    }

    // External HLS has short-lived sockets and a separate demux owner. Keep the
    // speculative owner on the playback registration, independent of either.
    private data class HlsWindow(val id: String, val owner: IsoReadSession, var start: Long)
    private var hlsWindow: HlsWindow? = null

    fun discPlaybackBytes(file: IsoVirtualFile, videoHeight: Int) = policy.blockBytes(file.rawSize, videoHeight)

    fun discHlsBytes(file: IsoVirtualFile, videoHeight: Int): Int? =
        if (policy.constrained) null else discPlaybackBytes(file, videoHeight)

    @Synchronized fun prefetchDiscHls(id: String, file: IsoVirtualFile, start: Long, sourceSize: Long,
                                      videoHeight: Int, seek: Boolean, fetch: (Long, Long, IsoReadSession) -> ByteArray) {
        val current = hlsWindow?.takeIf { it.id == id && !it.owner.isCancelled } ?: run {
            hlsWindow?.owner?.cancel("Blu-ray title changed")
            val owner = IsoReadSession(cancelOrphanedReads = true)
            val lease = ArchiveProxyStreams.registry.register(id, false, true, owner::cancel)
            owner.onCancel { lease.close() }
            HlsWindow(id, owner, start).also { hlsWindow = it }
        }
        // A late rendition can read an earlier segment without moving the window back.
        if (!seek && start < current.start) return
        current.start = start
        prefetchPlayback(file, start, sourceSize, current.owner, seek, videoHeight, fetch)
    }

    private var dvdWindow = emptySet<IsoBlockKey>()

    /** Share the normal 4 MiB disk slots and demand executor. Leave one of six
     * upstream lanes free for a late rendition, subtitle or metadata read. */
    fun prefetchDvd(file: IsoVirtualFile, start: Long, session: IsoReadSession,
                    fetch: (Long, Long, IsoReadSession) -> ByteArray) {
        val desired = file.dvdBlocks(start, 5).mapTo(linkedSetOf()) { key(it.first, it.last, BLOCK_BYTES) }
        synchronized(lock) {
            session.checkActive()
            val consumed = dvdWindow - desired
            blocks.discard(consumed)
            consumed.forEach { flights[it]?.cacheable = false }
            dvdWindow = desired
            for (key in desired) {
                if (blocks.contains(key)) continue
                val flight = flight(key, fetch)
                flight.cacheable = true
                flight.stopWhenUnused = true
                keepWarm(key, flight, session)
                schedule(flight, priority = true)
            }
        }
    }

    private fun hlsRetention(file: IsoVirtualFile, start: Long): List<LongRange> {
        val behind = (start - HLS_TRAILING_BYTES).coerceAtLeast(0)
        val until = minOf(file.size, start + HLS_AHEAD_BYTES)
        return file.mappedRanges(behind, (until - behind).toInt())
    }

    fun prefetchHls(file: IsoVirtualFile, start: Long, sourceSize: Long, session: IsoReadSession,
                    seek: Boolean, fetch: (Long, Long, IsoReadSession) -> ByteArray): List<java.util.concurrent.Future<Int>> {
        val ahead = file.mappedRanges(start, minOf(file.size - start, HLS_AHEAD_BYTES).toInt())
        return prefetchBlocks(ahead, sourceSize, session, seek, seek, fetch, playback = true, retained = hlsRetention(file, start))
    }

    /** Only issue parallel GETs for the segment being consumed. Overlapping audio/video
     * requests share both flights and disk pins until their individual sockets finish. */
    fun requestHlsSegment(file: IsoVirtualFile, start: Long, end: Long, sourceSize: Long, session: IsoReadSession,
                          seek: Boolean, fetch: (Long, Long, IsoReadSession) -> ByteArray) {
        val ranges = file.mappedRanges(start, minOf(end - start, HLS_AHEAD_BYTES).toInt())
        val keys = blockKeys(ranges, sourceSize, Int.MAX_VALUE)
        synchronized(lock) {
            session.checkActive()
            blocks.protect(keys, session)
        }
        prefetchBlocks(ranges, sourceSize, session, priority = true, discSeek = seek, fetch = fetch,
            playback = true, retained = hlsRetention(file, start), demand = true)
    }

    fun prefetch(ranges: List<LongRange>, sourceSize: Long, session: IsoReadSession,
                 priority: Boolean = false, fetch: (Long, Long, IsoReadSession) -> ByteArray) =
        prefetchBlocks(ranges, sourceSize, session, priority, discSeek = false, fetch)

    fun prefetchSeek(file: IsoVirtualFile, start: Long, sourceSize: Long, session: IsoReadSession,
                     fetch: (Long, Long, IsoReadSession) -> ByteArray) =
        prefetchBlocks(file.seekRanges(start), sourceSize, session, priority = true, discSeek = true, fetch)

    private fun blockKeys(ranges: List<LongRange>, sourceSize: Long, limit: Int, blockBytes: Int = BLOCK_BYTES): Set<IsoBlockKey> {
        val keys = LinkedHashSet<IsoBlockKey>()
        for (range in ranges) {
            var start = range.first / blockBytes * blockBytes
            while (start <= range.last && start < sourceSize) {
                keys.add(key(start, minOf(start + blockBytes, sourceSize) - 1, blockBytes))
                if (keys.size == limit) return keys
                start += blockBytes
            }
        }
        return keys
    }

    // Called under lock. A second socket may still be consuming the old head.
    private fun discardConsumed(previous: Set<IsoBlockKey>) {
        val consumed = previous.filterTo(mutableSetOf()) { key -> discWindows.values.none { key in it } }
        consumed.forEach { flights[it]?.cacheable = false }
        discBlocks.discard(consumed)
    }

    private fun prefetchBlocks(ranges: List<LongRange>, sourceSize: Long, session: IsoReadSession, priority: Boolean,
                               discSeek: Boolean, fetch: (Long, Long, IsoReadSession) -> ByteArray,
                               playback: Boolean = false, retained: List<LongRange>? = null,
                               demand: Boolean = false, blockBytes: Int = BLOCK_BYTES): List<java.util.concurrent.Future<Int>> {
        val target = ranges.firstOrNull()?.first ?: return emptyList()
        val limit = when {
            demand -> Int.MAX_VALUE
            blockBytes >= DISC_BLOCK_BYTES -> policy.windowBlocks
            playback -> IsoRangeReader.PLAYBACK_LANES
            discSeek -> IsoRangeReader.MAX_CONCURRENT_READS
            else -> Int.MAX_VALUE
        }
        val desired = blockKeys(ranges, sourceSize, limit, blockBytes)
        val keep = retained?.let { blockKeys(it, sourceSize, Int.MAX_VALUE) } ?: desired
        val keepFlights = if (demand) desired else keep
        var abandoned: Collection<Flight> = emptyList()
        try {
            return synchronized(lock) {
                session.checkActive()
                if (!demand && blocks.hasDemand() && (!priority || retained != null)) return emptyList()
                if (retained == null && !priority && flights.any { it.value.discSeek } && desired.none { flights[it]?.discSeek == true })
                    return emptyList()
                if (blockBytes >= DISC_BLOCK_BYTES) {
                    val previous = discWindows.put(session, desired)
                    if (previous == null) session.onCancel {
                        synchronized(lock) {
                            val old = discWindows.remove(session)
                            if (old != null && discWindows.isNotEmpty()) discardConsumed(old)
                        }
                    } else if (previous != desired) discardConsumed(previous)
                }
                val windowMoved = playbackBlocks != keep
                if (playback) playbackBlocks = keep
                val far = retained == null && window.isNotEmpty() && window.all {
                    target < it.first - 4L * BLOCK_BYTES || target - it.last - 1 > 4L * BLOCK_BYTES
                }
                window = ranges
                if (discSeek) {
                    // The player can close the old socket just after its timeline gesture.
                    // Keep shared demand alive until it detaches, then skip the orphan grace period.
                    flights.forEach { (key, flight) ->
                        flight.retireAfterDemand = key !in keepFlights && !blocks.pinned(key)
                        flight.discSeek = key in desired
                    }
                }
                val replaceWindow = discSeek || far || priority && !demand
                val progressive = playback && retained == null
                if (replaceWindow || progressive && windowMoved) {
                    abandoned = flights.filter { (key, flight) ->
                        val obsolete = replaceWindow || flight.warmers.size == 1 && session in flight.warmers
                        obsolete && (flight.readers == 0 || progressive && discSeek) && key !in keepFlights && !blocks.pinned(key)
                    }.also { flights.keys.removeAll(it.keys) }.values
                }
                // Each queued key is just a cancellable FutureTask. The six shared workers
                // pull the next missing block on completion, even if the cursor is stationary.
                // Never enqueue past the bounded disk window when playback is paused.
                desired.mapNotNull { key ->
                    if (storeFor(key).contains(key)) return@mapNotNull null
                    val flight = flight(key, fetch)
                    flight.cacheable = true
                    if (discSeek) flight.discSeek = true
                    keepWarm(key, flight, session)
                    schedule(flight, priority || playback && retained == null)
                    flight.result
                }
            }
        } finally {
            abandoned.forEach { it.abort(if (priority) "ISO timeline seek" else "abandoned read-ahead after seek") }
        }
    }

    // Called under lock. Keep a progressive download alive between consecutive socket writes.
    private fun keepWarm(key: IsoBlockKey, flight: Flight, session: IsoReadSession) {
        if (session in flight.warmers) return
        val registration = session.onCancel { release(key, flight, session, warmer = true) }
        session.checkActive()
        flight.warmers[session] = registration
    }

    // FutureTask runs only once, even when demand promotes a queued speculative block.
    private fun schedule(flight: Flight, priority: Boolean) {
        if (priority && !flight.foreground) {
            flight.foreground = true
            executor.execute(flight.task)
        } else if (!priority && !flight.foreground && !flight.scheduled) {
            flight.scheduled = true
            warmWorkers.execute(flight.task)
        }
    }

    private fun flight(key: IsoBlockKey, fetch: (Long, Long, IsoReadSession) -> ByteArray): Flight =
        flights.getOrPut(key) {
            Flight(key.discBytes != 0 && policy.constrained).also { created ->
                if (key.discBytes != 0) {
                    created.owner.rangeWindowBytes = key.discBytes
                }
                created.task = object : java.util.concurrent.FutureTask<Int>({
                    created.owner.checkActive()
                    IsoFetchBuffers.acquire(created.constrainedDisc)
                    val store = storeFor(key)
                    val generation = store.epoch()
                    try {
                        created.owner.checkActive()
                        if (key.discBytes != 0) synchronized(lock) {
                            // Seek detaches a whole window before aborting its tasks. A freed
                            // worker must not start another stale GET in that interval.
                            if (flights[key] !== created || created.readers == 0 && created.warmers.keys.all { it.isCancelled })
                                throw java.io.InterruptedIOException("Blu-ray window retired")
                        }
                        created.owner.allocateBlock = { length ->
                            (created.pooled ?: IsoFetchBuffers.buffer(length)).also { created.pooled = it }
                        }
                        val length = Math.toIntExact(key.end - key.start + 1)
                        // A queued flight can outlive a seek and wait behind six leased buffers.
                        // Recheck the disk index at dispatch as well as at reader admission.
                        val disk = if (store.contains(key)) created.owner.blockBuffer(length).takeIf {
                            store.copy(key, 0, it, 0, length)
                        } else null
                        val data = disk ?: fetch(key.start, key.end, created.owner)
                        if (data.size != length) throw EOFException("Incomplete ISO cache block")
                        if (disk == null && synchronized(lock) { created.cacheable && flights[key] === created }) {
                            store.write(key, generation, data) { commit ->
                                synchronized(lock) {
                                    if (created.cacheable && flights[key] === created) commit()
                                }
                            }
                        }
                        synchronized(created.progress) { created.buffer = data; created.available = data.size }
                        data.size
                    } finally {
                        synchronized(lock) {
                            created.owner.allocateBlock = null
                            flights.remove(key, created)
                            created.leased = true
                            created.finished = true
                            releaseBuffer(created)
                        }
                    }
                }) {
                    override fun run() = DiscScheduling.playback(key.discBytes != 0 && !isDone) { super.run() }

                    override fun setException(error: Throwable) {
                        // Future.get() may return before done() runs. A retry must see a new flight.
                        synchronized(lock) { flights.remove(key, created) }
                        super.setException(error)
                    }

                    override fun done() {
                        try { created.result.complete(get()) }
                        catch (error: java.util.concurrent.ExecutionException) { created.result.completeExceptionally(error.cause ?: error) }
                        catch (_: java.util.concurrent.CancellationException) { created.result.cancel(false) }
                        synchronized(created.progress) { created.progress.notifyAll() }
                        synchronized(lock) {
                            flights.remove(key, created)
                            created.warmers.values.forEach { it.close() }
                            created.warmers.clear()
                        }
                    }
                }
            }
        }

    private fun releaseBuffer(flight: Flight) {
        if (flight.finished && flight.leased && flight.readers == 0) {
            flight.leased = false
            synchronized(flight.progress) {
                IsoFetchBuffers.release(if (flight.owner.isCancelled) null else flight.pooled, flight.constrainedDisc)
                flight.pooled = null
                flight.buffer = null
            }
        }
    }

    private fun release(key: IsoBlockKey, flight: Flight, session: IsoReadSession, warmer: Boolean) {
        synchronized(lock) {
            if (warmer) flight.warmers.remove(session) else flight.readers--
            releaseBuffer(flight)
            if (flight.readers != 0 || flights[key] !== flight) return
            // External players commonly close the old Range before opening its replacement.
            // Reuse the bounded orphan timer below, but never defer explicit stop or seek.
            val immediate = !session.allowRangeReconnect &&
                (key.discBytes != 0 || session.cancelOrphanedReads && session.isCancelled)
            val stop = flight.warmers.isEmpty() && (flight.stopWhenUnused || immediate)
            if (stop || flight.retireAfterDemand && !blocks.pinned(key)) {
                flights.remove(key)
                return@synchronized
            }
            if (flight.warmers.isNotEmpty()) return
            val generation = ++flight.idleGeneration
            // A completed download can leave the LRU before this grace period expires.
            val idleFlight = java.lang.ref.WeakReference(flight)
            orphanTimer.schedule({
                val candidate = idleFlight.get() ?: return@schedule
                val orphan = synchronized(lock) {
                    generation == candidate.idleGeneration && candidate.readers == 0 &&
                        candidate.warmers.isEmpty() && flights.remove(key, candidate)
                }
                if (orphan) candidate.abort("last proxy client closed")
            }, 1500, java.util.concurrent.TimeUnit.MILLISECONDS)
            return
        }
        flight.abort(if (flight.stopWhenUnused) "player stopped" else "last proxy client closed")
    }

    fun read(start: Long, end: Long, extentStart: Long, extentEnd: Long,
             session: IsoReadSession, blockBytes: Int = synchronized(lock) { discWindows[session]?.firstOrNull()?.discBytes ?: BLOCK_BYTES },
             fetch: (Long, Long, IsoReadSession) -> ByteArray): ByteArray {
        require(blockBytes in 1..policy.maxBlockBytes)
        require(start >= extentStart && end >= start && end <= extentEnd && end - start < Int.MAX_VALUE)
        val result = ByteArray((end - start + 1).toInt())
        var cursor = start
        while (cursor <= end) {
            session.checkActive()
            val from = extentStart + ((cursor - extentStart) / blockBytes) * blockBytes
            val to = from + minOf(blockBytes.toLong() - 1, extentEnd - from)
            val key = key(from, to, blockBytes)
            val count = (minOf(end, to) - cursor + 1).toInt()
            block(key, (cursor - from).toInt(), result, (cursor - start).toInt(), count, session, fetch)
            cursor += count
        }
        return result
    }

    private fun block(
        key: IsoBlockKey,
        offset: Int, dest: ByteArray, at: Int, count: Int,
        session: IsoReadSession,
        fetch: (Long, Long, IsoReadSession) -> ByteArray
    ) {
        val required = offset + count
        session.checkActive()
        if (storeFor(key).copy(key, offset, dest, at, count)) {
            session.checkActive()
            return
        }
        val flight = synchronized(lock) {
            session.checkActive()
            flight(key, fetch).also { it.readers++; schedule(it, true) }
        }
        val released = java.util.concurrent.atomic.AtomicBoolean()
        fun detach() { if (released.compareAndSet(false, true)) release(key, flight, session, warmer = false) }
        val registration = session.onCancel {
            synchronized(flight.progress) { flight.progress.notifyAll() }
            detach()
        }
        try {
            val prefix = synchronized(flight.progress) {
                while (!flight.result.isDone && flight.available < required) {
                    session.checkActive()
                    flight.progress.wait()
                }
                session.checkActive()
                val data = flight.buffer
                if (data != null && required < data.size && flight.available >= required) {
                    data.copyInto(dest, at, offset, required)
                    true
                } else false
            }
            if (prefix) synchronized(lock) { if (flights[key] === flight) keepWarm(key, flight, session) }
            else {
                try { flight.result.get() }
                catch (error: java.util.concurrent.ExecutionException) { throw (error.cause ?: error) }
                synchronized(flight.progress) {
                    session.checkActive()
                    checkNotNull(flight.buffer).copyInto(dest, at, offset, required)
                }
            }
        } finally {
            registration.close()
            detach()
        }
    }

    internal fun activeReaders(): Int = synchronized(lock) { flights.values.sumOf { it.readers } }
    internal fun cachedBytes() = blocks.bytes(this) + discBlocks.bytes(this)
    fun evict() {
        blocks.evict()
        discBlocks.evict()
    }
    fun retainStartupBlock() {
        blocks.remove(this, keepStartup = true)
        discBlocks.remove(this, keepStartup = true)
    }

    fun cancelOrphans() {
        val orphans = synchronized(lock) {
            // A socket's cancellation callback may still be detaching when stop arrives.
            flights.values.forEach { it.stopWhenUnused = true }
            flights.filterValues { it.readers == 0 && it.warmers.isEmpty() }
                .also { flights.keys.removeAll(it.keys) }.values
        }
        orphans.forEach { it.abort("player stopped") }
    }

    fun cancelFlights() {
        synchronized(this) {
            hlsWindow?.owner?.cancel("playback session ended")
            hlsWindow = null
        }
        val active = synchronized(lock) {
            playbackBlocks = emptySet()
            window = emptyList()
            flights.values.toList().also { flights.clear() }
        }
        active.forEach { it.abort("playback session ended") }
    }
    fun clear() {
        cancelFlights()
        blocks.remove(this)
        discBlocks.remove(this)
    }
}

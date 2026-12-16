package com.gdstream

import java.io.File
import java.io.InterruptedIOException
import java.io.OutputStream
import java.io.RandomAccessFile
import java.util.concurrent.Executor

/** A single writer publishes contiguous TS bytes. Every socket has its own cursor, including
 * clients joining after the demux has started. Disk I/O never waits for a socket write. */
internal class HlsSpool(private val directory: File?) : OutputStream() {
    // Only the producer opens the file, after leaving the cache admission lock.
    @Volatile private var disk: RandomAccessFile? = null
    private val lock = Object()
    private var length = 0L
    private var finished = false
    private var failure: Throwable? = null

    override fun write(b: Int) = write(byteArrayOf(b.toByte()))
    override fun write(b: ByteArray, off: Int, len: Int) {
        val file = disk ?: File.createTempFile("bluray-hls-", ".ts", directory).let { path ->
            try { RandomAccessFile(path, "rw").also { disk = it } } finally { path.delete() }
        }
        // Single appending writer. Positional reads never change the write cursor.
        file.write(b, off, len)
        synchronized(lock) {
            length += len
            lock.notifyAll()
        }
    }

    fun finish(error: Throwable?) = synchronized(lock) {
        failure = error
        finished = true
        lock.notifyAll()
    }

    fun size(session: IsoReadSession): Long = synchronized(lock) {
        while (!finished) { session.checkActive(); lock.wait(200) }
        session.checkActive()
        failure?.let { throw it }
        length
    }

    fun read(position: Long, bytes: ByteArray, session: IsoReadSession): Int {
        val count = synchronized(lock) {
            while (position >= length && !finished) { session.checkActive(); lock.wait(200) }
            session.checkActive()
            failure?.let { throw it }
            if (position >= length) return -1
            minOf(bytes.size.toLong(), length - position).toInt()
        }
        val buffer = java.nio.ByteBuffer.wrap(bytes, 0, count)
        val channel = checkNotNull(disk).channel
        while (buffer.hasRemaining()) {
            if (channel.read(buffer, position + buffer.position()) <= 0) throw java.io.EOFException()
        }
        return count
    }
    override fun close() { disk?.close() }
}

private typealias HlsLoad = (Int, IsoReadSession, OutputStream, OutputStream) -> Unit

internal class BluRaySegmentCache {
    private data class Key(val id: String, val index: Int)
    private class Entry(directory: File?, private val executor: Executor) {
        val video = HlsSpool(directory)
        val audio = HlsSpool(directory)
        val owner = IsoReadSession(cancelOrphanedReads = true)
        var readers = 0
        // The producer owns one reference and transfers it to the LRU only on success.
        var retained = true
        fun disposeIfUnused() {
            if (!retained && readers == 0) {
                val close = Runnable { try { video.close() } finally { audio.close() } }
                try { executor.execute(close) }
                catch (_: java.util.concurrent.RejectedExecutionException) { close.run() }
            }
        }
    }
    internal class Rendition(
        private val spool: HlsSpool, private val session: IsoReadSession, private val release: () -> Unit
    ) : AutoCloseable {
        fun size() = spool.size(session)
        fun read(position: Long, count: Int): ByteArray = ByteArray(count).also {
            check(spool.read(position, it, session) == count) { "Incomplete cached HLS range" }
        }

        fun stream(out: OutputStream) {
            val bytes = ByteArray(188 * 512)
            var position = 0L
            while (true) {
                val count = spool.read(position, bytes, session)
                if (count < 0) break
                out.write(bytes, 0, count)
                out.flush()
                position += count
            }
        }
        override fun close() = release()
    }
    private val cached = LinkedHashMap<Key, Entry>(8, .75f, true)
    private val flights = mutableMapOf<Key, Entry>()
    private var latest: Key? = null

    // Called with the cache lock held so a second socket always joins the same producer.
    private fun start(key: Key, directory: File?, executor: Executor, load: HlsLoad): Entry {
        val entry = Entry(directory, executor)
        val lease = ArchiveProxyStreams.registry.register(key.id, false, true, entry.owner::cancel)
        flights[key] = entry
        try {
            executor.execute {
                var failure: Throwable? = null
                try {
                    entry.owner.checkActive()
                    val video = entry.video.buffered(188 * 512)
                    val audio = entry.audio.buffered(188 * 512)
                    load(key.index, entry.owner, video, audio)
                    video.flush()
                    audio.flush()
                    entry.owner.checkActive()
                } catch (e: Throwable) {
                    failure = e
                } finally {
                    finish(key, entry, failure)
                    lease.close()
                    entry.owner.cancel()
                }
            }
        } catch (e: Throwable) {
            lease.close()
            finish(key, entry, e)
            throw e
        }
        return entry
    }

    @Synchronized private fun finish(key: Key, entry: Entry, error: Throwable?) {
        val current = flights.remove(key, entry)
        val failure = error ?: if (current && !entry.owner.isCancelled) null else InterruptedIOException("HLS build cancelled")
        entry.video.finish(failure)
        entry.audio.finish(failure)
        if (failure == null) {
            cached[key] = entry
            if (cached.size > 8) evict(cached.keys.first())
        } else {
            entry.retained = false
            entry.disposeIfUnused()
        }
    }

    @Synchronized fun open(id: String, index: Int, last: Int, audio: Boolean, playback: Boolean,
                           session: IsoReadSession, directory: File?, executor: Executor, onDemand: () -> Unit,
                           load: HlsLoad): Rendition {
        session.checkActive()
        val key = Key(id, index)
        val next = Key(id, index + 1)
        // Audio can trail the video by several segments during track selection.
        if (playback && (!audio || latest?.id != id) && latest != key) {
            latest = key
            for ((old, entry) in flights.toMap()) {
                if (old != key && old != next && entry.readers == 0) {
                    flights.remove(old)
                    entry.owner.cancel("HLS playback window moved")
                }
            }
        }

        val cachedEntry = cached[key]
        val entry = cachedEntry ?: run {
            if (playback) onDemand()
            flights[key]?.takeUnless { it.owner.isCancelled } ?: start(key, directory, executor, load)
        }
        entry.readers++
        fun warmNext() {
            if (playback && latest == key && index < last && cached[key] === entry && next !in flights && next !in cached &&
                flights.values.none { it.readers > 0 }) {
                try { start(next, directory, executor, load) } catch (e: Exception) { DebugLogger.log("HLS_PREWARM", isoFailureDetails(e)) }
            }
        }
        if (cachedEntry != null) warmNext()
        val spool = if (audio) entry.audio else entry.video
        return Rendition(spool, session) {
            synchronized(this) {
                // The current pair belongs to playback, not to either HTTP socket. A replacement
                // reader joins the live spool. Window advance and clear(id) retire stale producers.
                if (--entry.readers == 0 && latest != key && flights.remove(key, entry))
                    entry.owner.cancel("Last HLS client closed")
                entry.disposeIfUnused()
                warmNext()
            }
        }
    }

    private fun evict(key: Key) {
        cached.remove(key)?.let { it.retained = false; it.disposeIfUnused() }
    }

    @Synchronized fun clear(id: String? = null) {
        if (id == null || latest?.id == id) latest = null
        cached.keys.filter { id == null || it.id == id }.forEach(::evict)
        for (key in flights.keys.filter { id == null || it.id == id }) flights.remove(key)?.owner?.cancel("HLS playback stopped")
    }
}

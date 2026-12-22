package com.gdstream

import java.io.EOFException
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

internal class IsoClientDisconnected(cause: IOException) : IOException("Client closed proxy response", cause)
internal class IsoProxyReadException(val start: Long, val count: Int, cause: Throwable) :
    IOException("ISO proxy read failed: virtual bytes=$start-${start + count - 1L}", cause)

internal data class HttpByteRange(val start: Long, val end: Long, val partial: Boolean, val openEnded: Boolean = !partial) {
    val length: Long get() = end - start + 1

    companion object {
        fun parse(header: String?, size: Long): HttpByteRange {
            require(size >= 0)
            if (header == null) return HttpByteRange(0, size - 1, false)
            val match = Regex("bytes=(\\d*)-(\\d*)", RegexOption.IGNORE_CASE).matchEntire(header.trim())
                ?: throw IOException("Invalid or multiple byte ranges")
            val (first, last) = match.destructured
            val start: Long
            val end: Long
            if (first.isEmpty()) {
                val suffix = last.toLongOrNull() ?: throw IOException("Invalid suffix range")
                if (suffix <= 0 || size == 0L) throw IOException("Unsatisfiable suffix range")
                start = (size - suffix).coerceAtLeast(0)
                end = size - 1
            } else {
                start = first.toLongOrNull() ?: throw IOException("Invalid range start")
                end = if (last.isEmpty()) size - 1 else
                    (last.toLongOrNull() ?: throw IOException("Invalid range end")).coerceAtMost(size - 1)
                if (start >= size || start > end) throw IOException("Unsatisfiable byte range")
            }
            return HttpByteRange(start, end, true, last.isEmpty())
        }
    }
}

/** A concatenation of file extents, with one continuous 192 -> 188 byte packet address space. */
internal class IsoVirtualFile(
    private val extents: List<Pair<Long, Long>>,
    private val bdav: Boolean
) {
    val rawSize: Long = extents.fold(0L) { sum, (offset, length) ->
        require(offset >= -1 && length > 0 && (offset < 0 || offset <= Long.MAX_VALUE - length))
        Math.addExact(sum, length)
    }
    val size: Long = if (bdav) (rawSize / 192L) * 188L else rawSize

    fun readRaw(start: Long, length: Int, fetch: (Long, Long) -> ByteArray): ByteArray {
        return collect(start, length, false, fetch)
    }

    private fun collect(start: Long, length: Int, borrow: Boolean, fetch: (Long, Long) -> ByteArray): ByteArray {
        require(start >= 0 && length >= 0 && start <= rawSize - length)
        var output: ByteArray? = null
        var skip = start
        var pos = 0
        for ((offset, size) in extents) {
            if (skip >= size) { skip -= size; continue }
            val take = minOf(size - skip, (length - pos).toLong()).toInt()
            if (offset >= 0 && take > 0) {
                val data = fetch(offset + skip, offset + skip + take - 1)
                if (data.size != take) throw EOFException("Truncated ISO extent: ${data.size}/$take bytes")
                // A complete contiguous fetch can feed read-only M2TS unpacking
                // directly. Patching callers still require a private mutable copy.
                if (borrow && take == length) return data
                if (output == null) output = ByteArray(length)
                data.copyInto(output, pos)
            }
            pos += take
            if (pos == length) break
            skip = 0
        }
        if (pos != length) throw EOFException("Incomplete ISO extent map")
        return output ?: ByteArray(length)
    }

    fun read(start: Long, length: Int, fetch: (Long, Long) -> ByteArray, patchPacket: ((ByteArray, Int) -> Unit)? = null): ByteArray {
        require(start >= 0 && length >= 0 && start <= size - length)
        if (!bdav || length == 0) return readRaw(start, length, fetch)
        val firstPacket = start / 188L
        val lastPacket = (start + length - 1) / 188L
        val raw = collect(firstPacket * 192L, ((lastPacket - firstPacket + 1) * 192L).toInt(), patchPacket == null, fetch)
        val result = ByteArray(length)
        var output = 0
        var skip = (start % 188L).toInt()
        for (p in raw.indices step 192) {
            patchPacket?.invoke(raw, p + 4)
            val take = minOf(188 - skip, length - output)
            raw.copyInto(result, output, p + 4 + skip, p + 4 + skip + take)
            output += take
            skip = 0
        }
        return result
    }

    fun seekRanges(start: Long, lanes: Int = IsoRangeReader.MAX_CONCURRENT_READS) = mappedRanges(start,
        minOf(size - start, IsoChunkCache.BLOCK_BYTES.toLong() * lanes).toInt())

    /** DVD HLS reads use extent-relative blocks, including a short tail at each VOB cut.
     * Sparse sectors consume virtual time but never generate an upstream request. */
    fun dvdBlocks(start: Long, limit: Int): Set<LongRange> {
        require(!bdav && start in 0..rawSize && limit > 0)
        var skip = start
        val ranges = linkedSetOf<LongRange>()
        for ((offset, length) in extents) {
            if (skip >= length) { skip -= length; continue }
            if (offset >= 0) {
                var pos = offset + skip / IsoChunkCache.BLOCK_BYTES * IsoChunkCache.BLOCK_BYTES
                val end = offset + length
                while (pos < end) {
                    val next = pos + minOf(end - pos, IsoChunkCache.BLOCK_BYTES.toLong())
                    ranges.add(pos until next)
                    if (ranges.size == limit) return ranges
                    pos = next
                }
            }
            skip = 0
        }
        return ranges
    }

    fun mappedRanges(start: Long, length: Int): List<LongRange> {
        val rawStart = if (bdav) (start / 188L) * 192L else start
        val rawEnd = if (bdav) ((start + length - 1) / 188L + 1) * 192L else start + length
        var cursor = 0L
        return extents.mapNotNull { (offset, size) ->
            val from = maxOf(cursor, rawStart)
            val until = minOf(cursor + size, rawEnd)
            val mapped = if (from < until) {
                if (offset < 0) null else (offset + from - cursor) until (offset + until - cursor)
            } else null
            cursor += size
            mapped
        }
    }

    fun physicalRanges(start: Long, length: Int) = mappedRanges(start, length).joinToString(",") { "${it.first}-${it.last}" }

    /** Preflight the first chunk before committing 200/206; later failures close a truncated body. */
    fun serve(
        method: String,
        rangeHeader: String?,
        mimeType: String,
        out: OutputStream,
        executor: ExecutorService,
        session: IsoReadSession = IsoReadSession(),
        durationUs: Long = 0,
        maxReadBytes: Int = IsoRangeReader.WINDOW_BYTES,
        onStreamStart: (() -> Unit)? = null,
        pipelineDepth: Int = IsoRangeReader.MAX_CONCURRENT_READS,
        firstReadBytes: Int = maxReadBytes,
        read: (Long, Int) -> ByteArray
    ): Boolean {
        session.log("ISO_PROXY_REQUEST", "method=$method requestedRange=${rangeHeader ?: "full"} size=$size")
        fun write(bytes: ByteArray) {
            try {
                var offset = 0
                while (offset < bytes.size) {
                    session.checkActive()
                    val count = minOf(64 * 1024, bytes.size - offset)
                    out.write(bytes, offset, count)
                    offset += count
                }
            } catch (e: IOException) { throw IsoClientDisconnected(e) }
        }
        fun flush() {
            try { out.flush() } catch (e: IOException) { throw IsoClientDisconnected(e) }
        }
        fun error(status: String, extra: String = "") {
            session.log("ISO_PROXY_STATUS", "HTTP=$status requestedRange=${rangeHeader ?: "full"}")
            try {
                write("HTTP/1.1 $status\r\n${extra}Content-Length: 0\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
                flush()
            } catch (_: IsoClientDisconnected) { }
        }
        if (!acceptArchiveRequest(method, rangeHeader, size, out, true)) return method == "OPTIONS"
        val range = HttpByteRange.parse(if (method == "HEAD") null else rangeHeader, size)
        var pendingStart = 0L
        var pendingCount = 0
        var sentHeaders = false
        data class Pending(val start: Long, val count: Int, val future: Future<ByteArray>)
        val queued = java.util.ArrayDeque<Pending>()
        try {
            var cursor = range.start
            fun awaitChunk(future: Future<ByteArray>?): ByteArray? {
                if (future == null) return null
                val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(120)
                while (true) {
                    session.checkActive()
                    try { return future.get(250, TimeUnit.MILLISECONDS) } catch (timeout: java.util.concurrent.TimeoutException) {
                        if (System.nanoTime() >= deadline) throw timeout
                    }
                }
            }
            fun prefetch(depth: Int) {
                while (queued.size < depth && cursor <= range.end && method != "HEAD") {
                    session.checkActive()
                    val start = cursor
                    val limit = if (bdav) (IsoRangeReader.WINDOW_BYTES / 192) * 188 else IsoRangeReader.WINDOW_BYTES
                    val count = minOf(limit, if (start == range.start) firstReadBytes else maxReadBytes).toLong().coerceAtMost(range.end - cursor + 1).toInt()
                    cursor += count
                    if (start == range.start || start / IsoRangeReader.WINDOW_BYTES != (start + count) / IsoRangeReader.WINDOW_BYTES)
                        session.log("ISO_PROXY_MAP", "virtual=$start-${start + count - 1} physical=${physicalRanges(start, count)}")
                    queued.add(Pending(start, count, executor.submit<ByteArray> {
                        session.checkActive()
                        read(start, count).also { if (it.size != count) throw EOFException("Short ISO proxy read") }
                    }))
                }
            }
            fun nextChunk(): ByteArray? {
                val next = queued.peekFirst() ?: return null
                pendingStart = next.start
                pendingCount = next.count
                val data = awaitChunk(next.future)
                queued.removeFirst()
                return data
            }
            // Admit only the active range head until its bytes are ready, including after seeks.
            prefetch(1)
            var chunk = nextChunk()
            val headers = buildString {
                append(if (range.partial) "HTTP/1.1 206 Partial Content\r\n" else "HTTP/1.1 200 OK\r\n")
                append("Content-Type: $mimeType\r\nAccept-Ranges: bytes\r\nContent-Length: ${range.length}\r\n")
                append("transferMode.dlna.org: Streaming\r\ncontentFeatures.dlna.org: DLNA.ORG_OP=01;DLNA.ORG_CI=0\r\n")
                if (durationUs > 0) {
                    val seconds = java.math.BigDecimal.valueOf(durationUs, 6).stripTrailingZeros().toPlainString()
                    append("X-Content-Duration: $seconds\r\nContent-Duration: $seconds\r\n")
                }
                if (range.partial) append("Content-Range: bytes ${range.start}-${range.end}/$size\r\n")
                append("Connection: keep-alive\r\nKeep-Alive: timeout=120\r\n\r\n")
            }
            session.log("ISO_PROXY_STATUS", "HTTP=${if (range.partial) 206 else 200} virtual=${range.start}-${range.end} length=${range.length}")
            sentHeaders = true
            write(headers.toByteArray(Charsets.US_ASCII))
            var delivered = 0L
            while (chunk != null) {
                prefetch(pipelineDepth)
                write(chunk)
                flush()
                if (delivered == 0L) onStreamStart?.invoke()
                delivered += chunk.size
                if (delivered == chunk.size.toLong() || delivered == range.length ||
                    delivered / IsoRangeReader.WINDOW_BYTES != (delivered - chunk.size) / IsoRangeReader.WINDOW_BYTES)
                    session.log("ISO_PROXY_CHUNK_COMPLETE", "sent=$delivered/${range.length} virtual=${range.start}-${range.end}")
                chunk = nextChunk()
            }
            flush()
            return true
        } catch (error: IsoClientDisconnected) {
            session.cancel("client write: ${isoFailureDetails(error)}")
            return false
        } catch (e: Exception) {
            if (session.isCancelled) return false
            if (!sentHeaders) try {
                // A signed redirect or Worker denial has already consumed its refresh.
                val extra = if (e.isoRangeFailure()?.status == 403) "X-Onyx-Range-Exhausted: 1\r\n" else ""
                error(isoProxyErrorStatus(e), extra)
            } catch (_: IsoClientDisconnected) { }
            throw IsoProxyReadException(pendingStart, pendingCount, e)
        } finally {
            session.cancel()
            queued.forEach { it.future.cancel(true) }
            queued.clear()
        }
    }
}

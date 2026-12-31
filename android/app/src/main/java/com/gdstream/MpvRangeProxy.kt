package com.gdstream

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.EOFException
import java.io.IOException
import java.io.InterruptedIOException
import java.net.InetAddress
import java.net.ProtocolException
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** One contiguous range of actual upstream bytes. Replaying bytes never moves the window. */
internal class MpvWindow(capacity: Int) {
    private var data: ByteArray? = if (capacity > 0) ByteArray(capacity) else null
    private var start = 0L
    private var end = 0L
    @Synchronized fun contains(pos: Long) = pos in start until end

    @Synchronized fun read(pos: Long, dst: ByteArray, limit: Int): Int {
        val ring = data ?: return 0
        if (!contains(pos)) return 0
        val index = (pos % ring.size).toInt()
        val count = minOf(limit.toLong(), end - pos, (ring.size - index).toLong()).toInt()
        ring.copyInto(dst, 0, index, index + count)
        return count
    }

    @Synchronized fun append(pos: Long, src: ByteArray, count: Int) {
        val ring = data ?: return
        if (pos != end) start = pos
        val index = (pos % ring.size).toInt()
        val first = minOf(count, ring.size - index)
        src.copyInto(ring, index, 0, first)
        if (count > first) src.copyInto(ring, 0, first, count)
        end = pos + count
        start = maxOf(start, end - ring.size)
    }

    @Synchronized fun clear() { data = null; start = 0; end = 0 }
}

/**
 * Single-source, single-consumer HTTP bridge. FFmpeg opens the new socket before
 * abandoning the previous one. A hit must not wait for a blocked write or upstream
 * read. Only the reader at the high-water mark pulls bytes from the network.
 */
internal class MpvRangeProxy(
    private val source: String, replay: Boolean = true, private val warn: (String) -> Unit
) : AutoCloseable {
    private val request = Request.Builder().url(source).header("User-Agent", "GDStream")
        .header("Accept-Encoding", "identity").build()
    private val isWorker = WorkerAccess.isWorker(source)
    private val account = WorkerAccess.session.version.account
    // The first Matroska switch may fetch deferred cues from EOF. Preserve
    // the playback socket and window while serving that small, unrelated read.
    private val media = Reader(if (replay) 23 * MIB else 0)
    private val tail = Reader(if (replay) MIB else 0)
    private val server = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
    private val path = "/onyx_" + UUID.randomUUID().toString().replace("-", "")
    val url = "http://127.0.0.1:${server.localPort}$path"
    private val writers = ThreadPoolExecutor(2, 2, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(1),
        { task -> Thread(task, "MpvRangeWriter") }, ThreadPoolExecutor.DiscardOldestPolicy())
    @Volatile private var client: Socket? = null
    @Volatile private var size = -1L
    @Volatile private var hits = 0L
    @Volatile private var opens = 0L
    @Volatile private var validator: String? = null
    val stats get() = "range-hits=$hits upstream-opens=$opens"

    init {
        thread(name = "MpvRangeAccept", isDaemon = true) {
            while (!server.isClosed) {
                val socket = try { server.accept() } catch (_: IOException) { break }
                try {
                    socket.soTimeout = 2000
                    socket.sendBufferSize = 128 * 1024
                    if (accept(socket)) continue
                } catch (_: IOException) { /* Invalid or abandoned local request. */ }
                runCatching { socket.close() }
            }
        }
    }

    private fun accept(socket: Socket): Boolean {
        val input = socket.getInputStream().buffered()
        val header = StringBuilder()
        while (header.length < 8192) {
            val ch = input.read()
            if (ch < 0) return false
            header.append(ch.toChar())
            if (ch == 10 && header.endsWith("\r\n\r\n")) break
        }
        if (!header.endsWith("\r\n\r\n")) return false
        val lines = header.toString().split("\r\n")
        val request = lines.first().split(' ')
        if (request.size != 3 || request[1] != path || request[0] !in listOf("GET", "HEAD")) return false
        val ranges = lines.filter { it.startsWith("Range:", true) }
        val range = ranges.firstOrNull()?.substringAfter(':')?.trim()
        val start = try {
            if (ranges.size > 1) throw IOException()
            HttpByteRange.parse(range, size.takeIf { it >= 0 } ?: Long.MAX_VALUE).start
        } catch (_: IOException) {
            errorResponse(socket, 416)
            return false
        }
        if (request[0] == "HEAD" && size >= 0) {
            headers(socket, HttpByteRange.parse(null, size))
            return false
        }
        synchronized(this) {
            if (server.isClosed) return false
            runCatching { client?.close() }
            client = socket
            // An unrelated seek can interrupt an old network read. A cache hit
            // keeps the body open to resume seamlessly after the replay.
            val reader = if (size > MIB && start >= size - MIB && !media.covers(start)) tail else media
            if (!reader.covers(start)) reader.cancel()
            writers.execute {
                try { reader.serve(socket, range, request[0] == "HEAD") }
                finally { runCatching { socket.close() } }
            }
        }
        return true
    }

    private fun active(socket: Socket) {
        if (client !== socket || server.isClosed ||
            (isWorker && WorkerAccess.session.version.account !== account)) throw InterruptedIOException()
    }

    private fun headers(socket: Socket, range: HttpByteRange) {
        val status = if (range.partial) "206 Partial Content" else "200 OK"
        val content = if (range.partial) "Content-Range: bytes ${range.start}-${range.end}/$size\r\n" else ""
        socket.getOutputStream().write(("HTTP/1.1 $status\r\nAccept-Ranges: bytes\r\n" +
            "${content}Content-Length: ${range.length}\r\nConnection: close\r\n\r\n").toByteArray())
    }

    private fun errorResponse(socket: Socket, code: Int) {
        val content = if (code == 416 && size >= 0) "Content-Range: bytes */$size\r\n" else ""
        socket.getOutputStream().write(("HTTP/1.1 $code Range failed\r\n$content" +
            "Content-Length: 0\r\nConnection: close\r\n\r\n").toByteArray())
    }

    private class Status(val code: Int) : IOException()

    private inner class Reader(capacity: Int) {
        private val window = MpvWindow(capacity)
        @Volatile private var cursor = -1L
        @Volatile private var call: Call? = null
        private var response: Response? = null
        private var last = -1L

        fun covers(start: Long) = start == cursor || window.contains(start)
        fun cancel() { call?.cancel() }
        fun close() {
            window.clear()
            cancel()
            synchronized(this) { disconnect() }
        }

        fun serve(socket: Socket, header: String?, head: Boolean) {
            var committed = false
            try {
                active(socket)
                if (size < 0) synchronized(this) {
                    active(socket)
                    if (size < 0) connect(socket, if (head) "bytes=0-0" else header ?: "bytes=0-")
                }
                val range = try { HttpByteRange.parse(if (head) null else header, size) }
                    catch (_: IOException) { throw Status(416) }
                if (head) { headers(socket, range); return }
                val out = socket.getOutputStream()
                val block = ByteArray(64 * 1024)
                var pos = range.start
                if (window.contains(pos)) hits++
                while (pos <= range.end) {
                    active(socket)
                    val limit = minOf(block.size.toLong(), range.end - pos + 1).toInt()
                    val count = window.read(pos, block, limit).takeIf { it > 0 } ?: synchronized(this) {
                        active(socket)
                        // An outstanding upstream read may have completed while we waited.
                        window.read(pos, block, limit).takeIf { it > 0 } ?: pull(socket, pos, range, block, limit)
                    }
                    active(socket)
                    if (!committed) { committed = true; headers(socket, range) }
                    out.write(block, 0, count)
                    pos += count
                }
            } catch (e: IOException) {
                // After a partial body, close short. FFmpeg reconnects at the first
                // missing byte. Never append a second HTTP header to media bytes.
                if (!committed && client === socket) runCatching { errorResponse(socket, (e as? Status)?.code ?: 502) }
            }
        }

        private fun pull(socket: Socket, pos: Long, range: HttpByteRange, block: ByteArray, limit: Int): Int {
            if (response == null || pos != cursor || call?.isCanceled() == true) {
                val end = if (range.openEnded) "" else range.end.toString()
                connect(socket, "bytes=$pos-$end")
            }
            try {
                val body = response?.body ?: throw EOFException()
                val n = body.byteStream().read(block, 0, minOf(limit.toLong(), last - pos + 1).toInt())
                if (n <= 0) throw EOFException()
                window.append(pos, block, n)
                cursor = pos + n
                if (cursor > last) disconnect()
                return n
            } catch (e: IOException) {
                report(e)
                disconnect()
                throw e
            }
        }

        private fun connect(socket: Socket, range: String) {
            disconnect()
            try {
                for (attempt in 0..1) {
                    active(socket)
                    val revision = WorkerAccess.beforeRange(source) { active(socket) }
                    val req = request.newBuilder().header("Range", range).build()
                    val next = if (isWorker) workerHttp.newCall(WorkerAccess.authorize(req)) else http.newCall(req)
                    call = next
                    active(socket)
                    opens++
                    val result = next.execute()
                    response = result
                    if (isWorker && attempt == 0 && result.code == 401) {
                        disconnect()
                        WorkerAccess.session.awaitReplacement(revision) { active(socket) }
                        continue
                    }
                    validate(result, range)
                    return
                }
            } catch (e: IOException) {
                report(e)
                disconnect()
                throw e
            }
        }

        // Do not mix different file revisions or silently accept an ignored seek.
        private fun validate(result: Response, range: String) {
            if (result.code != 206 && result.code != 200) throw Status(if (result.code >= 400) result.code else 502)
            val match = contentRange.matchEntire(result.header("Content-Range").orEmpty())
            val length = result.body?.contentLength() ?: -1L
            val total = if (result.code == 200) length else match?.groupValues?.get(3)?.toLongOrNull() ?: -1L
            val tag = result.header("ETag") ?: result.header("Last-Modified")
            if (total <= 0 || (size >= 0 && size != total) || (validator != null && tag != validator))
                throw IOException()
            val requested = HttpByteRange.parse(range, total)
            cursor = requested.start
            last = if (result.code == 200) {
                if (cursor != 0L) throw IOException()
                total - 1
            } else {
                if (match == null || match.groupValues[1].toLongOrNull() != cursor) throw IOException()
                match.groupValues[2].toLongOrNull() ?: throw IOException()
            }
            if (last !in cursor..requested.end || (length >= 0 && length != last - cursor + 1)) throw IOException()
            validator = tag
            size = total
        }

        private fun report(error: IOException) {
            if (call?.isCanceled() == true || server.isClosed) return
            warn(when (error) {
                is Status -> "upstream HTTP " + error.code
                is SocketTimeoutException -> "upstream timed out"
                is EOFException -> "upstream premature EOF"
                is ProtocolException -> "upstream protocol error or truncated body"
                else -> "upstream range I/O failed"
            })
        }

        private fun disconnect() {
            call?.cancel()
            response?.close()
            response = null
            call = null
        }
    }

    @Synchronized override fun close() {
        runCatching { server.close() }
        runCatching { client?.close() }
        client = null
        writers.shutdownNow()
        media.close()
        tail.close()
    }

    private companion object {
        const val MIB = 1024 * 1024
        val contentRange = Regex("""bytes (\d+)-(\d+)/(\d+)""", RegexOption.IGNORE_CASE)
        val http = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS).retryOnConnectionFailure(false).build()
        val workerHttp = http.newBuilder().followRedirects(false).build()
    }
}

package com.gdstream

import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection

/** Apply after authenticating the grant, before registering a playback reader.
 * Dynamic HLS resources get syntax validation here and bounds checks once muxed. */
internal fun acceptArchiveRequest(method: String, header: String?, size: Long?, out: OutputStream,
                                  keepAlive: Boolean = false): Boolean {
    val allow = "Allow: GET, HEAD, OPTIONS\r\n"
    fun respond(status: String, extra: String, reuse: Boolean = false): Boolean {
        out.write(("HTTP/1.1 $status\r\n${extra}Content-Length: 0\r\n" +
            "Connection: ${if (reuse) "keep-alive" else "close"}\r\n\r\n").toByteArray(Charsets.US_ASCII))
        out.flush()
        return false
    }
    return when (method) {
        "OPTIONS" -> respond("200 OK", allow + "Accept-Ranges: bytes\r\n", keepAlive)
        "HEAD" -> true // Return full representation metadata, ignoring Range per HTTP semantics.
        "GET" -> try {
            if (header != null) HttpByteRange.parse(header, size ?: Long.MAX_VALUE)
            true
        } catch (_: IOException) {
            respond("416 Range Not Satisfiable", if (size == null) "" else "Content-Range: bytes */$size\r\n")
        }
        else -> respond("405 Method Not Allowed", allow)
    }
}

/** Count body bytes even when BufferedOutputStream coalesces headers and media into one write. */
internal class HttpBodyCounter {
    private var matched = 0
    fun bodyBytes(bytes: ByteArray, offset: Int, length: Int): Int {
        if (matched == 4) return length
        val delimiter = byteArrayOf(13, 10, 13, 10)
        for (i in offset until offset + length) {
            matched = if (bytes[i] == delimiter[matched]) matched + 1 else if (bytes[i] == delimiter[0]) 1 else 0
            if (matched == 4) return offset + length - i - 1
        }
        return 0
    }
}

/** Full HLS GETs have no known demuxed length until the final PES. Flush the response
 * headers immediately and publish packet batches as they arrive. A failed producer must
 * close the connection without a terminating chunk (or a second HTTP status line). */
internal fun serveChunkedHls(out: OutputStream, session: IsoReadSession, produce: (OutputStream) -> Unit): Boolean {
    session.checkActive()
    val crlf = "\r\n".toByteArray(Charsets.US_ASCII)
    var sent = 0L
    var loggedFirstChunk = false
    val chunks = object : OutputStream() {
        override fun write(b: Int) = write(byteArrayOf(b.toByte()))
        override fun write(b: ByteArray, off: Int, len: Int) {
            if (len == 0) return
            session.checkActive()
            out.write(Integer.toHexString(len).toByteArray(Charsets.US_ASCII))
            out.write(crlf)
            out.write(b, off, len)
            out.write(crlf)
            sent += len
        }
        override fun flush() {
            out.flush()
            if (!loggedFirstChunk && sent > 0) {
                loggedFirstChunk = true
                session.log("ISO_PROXY_CHUNK_COMPLETE", "first=$sent chunked HLS")
            }
        }
    }.buffered(188 * 512)
    try {
        out.write(("HTTP/1.1 200 OK\r\nContent-Type: video/MP2T\r\nAccept-Ranges: bytes\r\n" +
            "Transfer-Encoding: chunked\r\ntransferMode.dlna.org: Streaming\r\n" +
            "contentFeatures.dlna.org: DLNA.ORG_OP=01;DLNA.ORG_CI=0\r\nConnection: keep-alive\r\n" +
            "Keep-Alive: timeout=120\r\n\r\n").toByteArray(Charsets.US_ASCII))
        out.flush()
        session.log("ISO_PROXY_STATUS", "HTTP=200 chunked HLS")
        produce(chunks)
        session.checkActive()
        chunks.flush()
        out.write("0\r\n\r\n".toByteArray(Charsets.US_ASCII))
        out.flush()
        session.log("ISO_PROXY_CHUNK_COMPLETE", "finished=$sent chunked HLS")
        return true
    } catch (e: Exception) {
        if (!session.isCancelled) session.log("HLS_STREAM_ERR", isoFailureDetails(e))
        return false
    }
}

/** Keep the inflater and downstream socket alive across upstream reconnects. The cursor
 * counts compressed/source bytes handed to the consumer, including an inflater's read-ahead. */
internal class ArchiveRangeInput(
    private var position: Long,
    private val end: Long,
    private val requireRange: Boolean,
    private val session: IsoReadSession,
    private val pause: (Long) -> Unit = session::awaitRetry,
    private val open: (Long, Long) -> HttpURLConnection
) : InputStream() {
    private var connection: HttpURLConnection? = null
    private var input: InputStream? = null
    private var responseEnd = end
    private var status: Int? = null
    private val retry = UpstreamRangeRetry()

    private fun connect() {
        val conn = open(position, end)
        connection = conn
        session.track(conn)
        status = conn.responseCode
        responseEnd = when (status) {
            206 -> {
                val header = conn.getHeaderField("Content-Range").orEmpty().trim()
                val range = contentRange.matchEntire(header) ?: throw IOException("Invalid archive Content-Range")
                val last = range.groupValues[2].toLongOrNull()
                val total = range.groupValues[3]
                val size = total.toLongOrNull()
                if (range.groupValues[1].toLongOrNull() != position || last == null ||
                    last !in position..end || (total != "*" && (size == null || last >= size))) throw IOException("Incorrect archive range")
                last
            }
            200 -> {
                if (requireRange && position > 0) throw IOException("Archive probe range ignored")
                end
            }
            else -> throw IOException("Archive upstream HTTP $status")
        }
        input = conn.inputStream.also { if (status == 200) it.discard(position, session) }
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        if (position > end) return -1
        while (true) {
            session.checkActive()
            try {
                if (input == null) connect()
                val count = checkNotNull(input).read(buffer, offset, minOf(length.toLong(), responseEnd - position + 1).toInt())
                if (count <= 0) throw EOFException("Truncated archive range at byte $position")
                position += count
                retry.reset()
                if (position > responseEnd) close()
                return count
            } catch (error: IOException) {
                val code = status ?: (error as? RangeConnectionException)?.status
                close()
                session.checkActive()
                val delay = retry.nextDelay(code, error) ?: throw error
                session.log("ARCHIVE_UPSTREAM_RETRY", "byte=$position HTTP=$code backoffMs=$delay")
                pause(delay)
            }
        }
    }

    override fun read(): Int {
        val one = ByteArray(1)
        return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 255
    }

    override fun close() {
        connection?.let(session::disconnect)
        connection = null
        input = null
        status = null
    }

    private companion object {
        val contentRange = Regex("""bytes (\d+)-(\d+)/(\d+|\*)""", RegexOption.IGNORE_CASE)
    }
}

internal fun InputStream.discard(count: Long, session: IsoReadSession) {
    if (count == 0L) return
    val buffer = ByteArray(64 * 1024)
    var left = count
    while (left > 0) {
        session.checkActive()
        val read = read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
        if (read <= 0) throw EOFException("Truncated archive prefix")
        left -= read
    }
}

internal fun serveArchiveRange(out: OutputStream, range: HttpByteRange, size: Long, mime: String,
                              session: IsoReadSession, transform: (ByteArray, Int, Long) -> Unit,
                              openBody: () -> InputStream) {
    var committed = false
    try {
        openBody().use { body ->
            val buffer = ByteArray(64 * 1024)
            var sent = 0L
            do {
                session.checkActive()
                val count = if (range.length == 0L) 0 else body.read(buffer, 0, minOf(range.length - sent, buffer.size.toLong()).toInt())
                if (count < 0 || (count == 0 && range.length > 0)) throw EOFException("Truncated archive member")
                if (!committed) {
                    committed = true
                    val status = if (range.partial) "206 Partial Content" else "200 OK"
                    val contentRange = if (range.partial) "Content-Range: bytes ${range.start}-${range.end}/$size\r\n" else ""
                    out.write(("HTTP/1.1 $status\r\nContent-Type: $mime\r\nAccept-Ranges: bytes\r\n" +
                        "Content-Length: ${range.length}\r\n${contentRange}Connection: close\r\n\r\n").toByteArray(Charsets.US_ASCII))
                }
                transform(buffer, count, sent)
                out.write(buffer, 0, count)
                if (sent == 0L) out.flush()
                sent += count
            } while (sent < range.length)
            out.flush()
        }
    } catch (error: IOException) {
        if (session.isCancelled) return
        if (!committed) {
            out.write("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
        }
        out.flush()
        session.log("ARCHIVE_PROXY_ERR", isoFailureDetails(error))
    }
}

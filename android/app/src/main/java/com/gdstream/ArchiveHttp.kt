package com.gdstream

import java.io.OutputStream

/** OPTIONS is metadata only; it must never prefetch media or supersede an active GET. */
internal fun writeArchiveOptions(method: String, out: OutputStream, keepAlive: Boolean = false): Boolean {
    if (method != "OPTIONS") return false
    out.write(("HTTP/1.1 200 OK\r\nAllow: GET, HEAD, OPTIONS\r\n" +
        "Accept-Ranges: bytes\r\nContent-Length: 0\r\nConnection: ${if (keepAlive) "keep-alive" else "close"}\r\n\r\n").toByteArray(Charsets.US_ASCII))
    out.flush()
    DebugLogger.log("ARCHIVE_PROXY_STATUS", "method=OPTIONS HTTP=200 length=0")
    return true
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

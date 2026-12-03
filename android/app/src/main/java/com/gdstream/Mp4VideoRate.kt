package com.gdstream

/** Read declared average bitrate from the video sample description. Skip mdat and sample tables. */
internal object Mp4VideoRate {
    private data class Box(val type: String, val payload: Long, val end: Long)

    fun read(head: ByteArray, length: Long, range: (Long, Int) -> ByteArray?): Long? {
        if (head.size < 8 || String(head, 4, 4, Charsets.US_ASCII) !in setOf("ftyp", "moov", "wide", "free")) return null
        var page = ByteArray(0)
        var pageAt = 0L
        var requests = 0
        fun bytes(at: Long, n: Int): ByteArray? {
            if (at < 0 || at > length - n) return null
            if (at <= head.size.toLong() - n) return head.copyOfRange(at.toInt(), at.toInt() + n)
            if (at < pageAt || at - pageAt > page.size - n) {
                if (++requests > 24) return null
                page = range(at, minOf(length - at, 32768L).toInt()) ?: return null
                pageAt = at
            }
            val start = (at - pageAt).toInt()
            return if (start <= page.size - n) page.copyOfRange(start, start + n) else null
        }
        fun uint(b: ByteArray, start: Int, n: Int): Long {
            var v = 0L
            repeat(n) { v = (v shl 8) or (b[start + it].toLong() and 255) }
            return v
        }
        // MPEG-4 Visual can declare avgBitrate in ES_Descriptor / DecoderConfigDescriptor.
        fun descriptorRate(b: ByteArray, start: Int, end: Int): Long {
            var p = start
            while (p + 2 <= end) {
                val tag = b[p++].toInt() and 255
                var size = 0
                var n = 0
                var more: Boolean
                do {
                    if (p >= end || ++n > 4) return 0
                    val v = b[p++].toInt() and 255
                    size = (size shl 7) or (v and 127)
                    more = v and 128 != 0
                } while (more)
                if (size > end - p) return 0
                if (tag == 4 && size >= 13) return uint(b, p + 9, 4)
                if (tag == 3 && size >= 3 && start == 4) {
                    val flags = b[p + 2].toInt() and 255
                    var child = p + 3 + (if (flags and 128 != 0) 2 else 0)
                    if (flags and 64 != 0) {
                        if (child >= p + size) return 0
                        child += 1 + (b[child].toInt() and 255)
                    }
                    if (flags and 32 != 0) child += 2
                    return descriptorRate(b, child, p + size)
                }
                p += size
            }
            return 0
        }
        fun boxes(start: Long, end: Long) = sequence {
            var pos = start
            var visited = 0
            while (pos <= end - 8 && ++visited <= 1024) {
                val b = bytes(pos, 8) ?: break
                val type = String(b, 4, 4, Charsets.US_ASCII)
                val small = uint(b, 0, 4)
                val header = if (small == 1L) 16 else 8
                val size = when (small) {
                    0L -> end - pos
                    1L -> bytes(pos + 8, 8)?.let { uint(it, 0, 8) } ?: break
                    else -> small
                }
                if (size < header || size > end - pos) break
                yield(Box(type, pos + header, pos + size))
                pos += size
            }
        }
        fun child(box: Box, type: String) = boxes(box.payload, box.end).firstOrNull { it.type == type }
        val moov = boxes(0, length).firstOrNull { it.type == "moov" } ?: return 0
        for (trak in boxes(moov.payload, moov.end).filter { it.type == "trak" }) {
            val mdia = child(trak, "mdia") ?: continue
            val handler = child(mdia, "hdlr") ?: continue
            if (handler.end - handler.payload < 12 || bytes(handler.payload + 8, 4)?.toString(Charsets.US_ASCII) != "vide") continue
            val minf = child(mdia, "minf") ?: continue
            val stbl = child(minf, "stbl") ?: continue
            val stsd = child(stbl, "stsd") ?: continue
            for (entry in boxes(stsd.payload + 8, stsd.end)) {
                for (field in boxes(entry.payload + 78, entry.end)) {
                    if (field.type == "btrt" && field.end - field.payload >= 12)
                        bytes(field.payload + 8, 4)?.let { uint(it, 0, 4) }?.takeIf { it > 0 }?.let { return it }
                    if (field.type == "esds" && field.end - field.payload in 6..16384) {
                        val b = bytes(field.payload, (field.end - field.payload).toInt()) ?: continue
                        descriptorRate(b, 4, b.size).takeIf { it > 0 }?.let { return it }
                    }
                }
            }
            break
        }
        return 0
    }
}

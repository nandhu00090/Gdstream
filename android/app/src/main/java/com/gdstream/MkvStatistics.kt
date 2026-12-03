package com.gdstream

/** Coordinates passed to read are relative to this MKV (including for a ZIP/RAR proxy URL). */
internal object MkvStatistics {
    private const val TAGS = 0x1254C367
    private const val SEEK_HEAD = 0x114D9B74
    private const val MAX_METADATA = 1024 * 1024
    private data class Element(val id: Int, val data: Int, val size: Long)

    private fun element(b: ByteArray, start: Int, end: Int): Element? {
        var p = start
        fun vint(id: Boolean): Long? {
            if (p >= end) return null
            val first = b[p++].toInt() and 255
            if (first == 0) return null
            val n = Integer.numberOfLeadingZeros(first) - 23
            if ((id && n > 4) || p + n - 1 > end) return null
            var v = if (id) first.toLong() else (first and (0xff ushr n)).toLong()
            repeat(n - 1) { v = (v shl 8) or (b[p++].toLong() and 255) }
            return if (!id && v == (1L shl (7 * n)) - 1) Long.MAX_VALUE else v
        }
        val id = vint(true) ?: return null
        val size = vint(false) ?: return null
        return Element(id.toInt(), p, size)
    }

    private inline fun children(b: ByteArray, start: Int, end: Int, visit: (Element, Int) -> Unit) {
        var p = start
        while (p < end) {
            val e = element(b, p, end) ?: break
            if (e.size > end - e.data) break
            p = e.data + e.size.toInt()
            visit(e, p)
        }
    }

    private fun uint(b: ByteArray, e: Element): Long {
        if (e.size !in 1..8) return 0
        var v = 0L
        repeat(e.size.toInt()) { v = (v shl 8) or (b[e.data + it].toLong() and 255) }
        return v
    }

    fun read(head: ByteArray, length: Long, range: (Long, Int) -> ByteArray?): Map<Long, Long> {
        val rates = mutableMapOf<Long, Long>()
        if (element(head, 0, head.size)?.id != 0x1A45DFA3) return rates
        val seeks = ArrayDeque<Pair<Int, Long>>()
        val seen = mutableSetOf<Long>()
        var segment = 0
        fun parse(b: ByteArray, master: Element, limit: Int) {
            children(b, master.data, limit) { child, end ->
                if (master.id == SEEK_HEAD && child.id == 0x4DBB) {
                    var id = 0
                    var pos = -1L
                    children(b, child.data, end) { e, _ ->
                        if (e.id == 0x53AB) id = uint(b, e).toInt()
                        if (e.id == 0x53AC) pos = uint(b, e)
                    }
                    if ((id == TAGS || id == SEEK_HEAD) && pos >= 0 && pos < length - segment)
                        seeks.addLast(id to segment + pos)
                } else if (master.id == TAGS && child.id == 0x7373) {
                    val targets = mutableListOf<Long>()
                    var rate = 0L
                    children(b, child.data, end) { field, stop ->
                        if (field.id == 0x63C0) children(b, field.data, stop) { e, _ ->
                            if (e.id == 0x63C5) uint(b, e).takeIf { it != 0L }?.let(targets::add)
                        }
                        if (field.id == 0x67C8) {
                            var key = ""
                            var value = ""
                            children(b, field.data, stop) { e, _ ->
                                if (e.size <= 64) {
                                    if (e.id == 0x45A3) key = String(b, e.data, e.size.toInt(), Charsets.UTF_8).trimEnd('\u0000')
                                    if (e.id == 0x4487) value = String(b, e.data, e.size.toInt(), Charsets.UTF_8).trimEnd('\u0000')
                                }
                            }
                            if (key.equals("BitRate", true) || key.equals("BPS", true) || key.startsWith("BPS-", true))
                                value.trim().toLongOrNull()?.takeIf { it > 0 }?.let { rate = it }
                        }
                    }
                    if (rate > 0) targets.forEach { rates[it] = rate }
                }
            }
        }

        var p = 0
        var foundTags = false
        while (p < head.size) {
            val e = element(head, p, head.size) ?: break
            if (e.id == 0x18538067) { segment = e.data; p = segment; continue }
            if (e.id == TAGS && e.size > head.size - e.data) seeks.addLast(TAGS to p.toLong())
            if (e.size > head.size - e.data) break
            val end = e.data + e.size.toInt()
            if (e.id == SEEK_HEAD || e.id == TAGS) {
                parse(head, e, end)
                if (e.id == TAGS) foundTags = true
                seen.add(p.toLong())
            }
            p = end
        }
        while (seeks.isNotEmpty() && seen.size < 20) {
            val (id, offset) = seeks.removeFirst()
            if (!seen.add(offset)) continue
            val prefix = range(offset, minOf(12L, length - offset).toInt()) ?: continue
            val e = element(prefix, 0, prefix.size) ?: continue
            if (e.id != id || e.size !in 1..MAX_METADATA.toLong() || e.size > length - offset - e.data) continue
            val body = range(offset + e.data, e.size.toInt()) ?: continue
            parse(body, e.copy(data = 0), body.size)
            if (id == TAGS) foundTags = true
        }
        if (!foundTags && length > head.size) {
            val n = minOf(length, 256 * 1024L).toInt()
            val tail = range(length - n, n) ?: return rates
            for (i in 0 until tail.size - 4) {
                if (tail[i] != 0x12.toByte() || tail[i+1] != 0x54.toByte() || tail[i+2] != 0xC3.toByte() || tail[i+3] != 0x67.toByte()) continue
                val e = element(tail, i, tail.size) ?: continue
                if (e.size <= tail.size - e.data) parse(tail, e, e.data + e.size.toInt())
            }
        }
        return rates
    }
}

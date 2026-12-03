package com.gdstream

import org.junit.Assert.*
import org.junit.Test

class MkvStatisticsTest {
    private fun hex(s: String) = s.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private fun e(id: String, body: ByteArray): ByteArray {
        val n = body.size
        val size = if (n < 127) byteArrayOf((128 or n).toByte())
            else byteArrayOf((64 or (n ushr 8)).toByte(), n.toByte())
        return hex(id) + size + body
    }
    private fun tag(uid: ByteArray, name: String, value: String) = e("7373",
        e("63c0", e("63c5", uid)) + e("67c8", e("45a3", name.toByteArray()) + e("4487", value.toByteArray())))
    private val video = hex("8000000000000001")
    private val audio = hex("03")
    private val ebml = e("1a45dfa3", byteArrayOf()) + hex("18538067ff")

    @Test fun seekHeadReadsOnlyTheTagWithinTheZipMemberAndSeparatesTrackUIDs() {
        val tags = e("1254c367", tag(audio, "BPS", "640000") + tag(video, "BPS-eng", "19865432"))
        val seek = e("114d9b74", e("4dbb", e("53ab", hex("1254c367")) + e("53ac", hex("050000"))))
        val member = ebml + seek + ByteArray(0x50000 - seek.size) + tags + ByteArray(320000)
        val base = 531
        val archive = ByteArray(base) + member + tag(video, "BPS", "123")
        val reads = mutableListOf<Long>()
        val rates = MkvStatistics.read(member.copyOf(200), member.size.toLong()) { offset, count ->
            assertTrue(offset >= 0 && offset + count <= member.size)
            reads.add(offset)
            archive.copyOfRange(base + offset.toInt(), base + offset.toInt() + count)
        }
        assertEquals(ebml.size + 0x50000L, reads.first())
        assertEquals(2, reads.size)
        assertEquals(19865432L, rates[Long.MIN_VALUE + 1])
        assertEquals(640000L, rates[3L])
    }

    @Test fun noSeekHeadFindsBitRateInTailAndMissingVideoTagStaysAbsent() {
        for (uid in listOf(video, audio)) {
            val member = ebml + ByteArray(300000) + e("1254c367", tag(uid, "BitRate", "7654321"))
            val rates = MkvStatistics.read(member.copyOf(128), member.size.toLong()) { offset, count ->
                member.copyOfRange(offset.toInt(), offset.toInt() + count)
            }
            assertEquals(if (uid === video) 7654321L else null, rates[Long.MIN_VALUE + 1])
        }
    }
}

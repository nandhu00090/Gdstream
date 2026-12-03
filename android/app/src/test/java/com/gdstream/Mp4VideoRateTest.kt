package com.gdstream

import org.junit.Assert.assertEquals
import org.junit.Test
import java.nio.ByteBuffer

class Mp4VideoRateTest {
    private fun word(n: Int) = ByteBuffer.allocate(4).putInt(n).array()
    private fun box(name: String, data: ByteArray) = word(data.size + 8) + name.toByteArray() + data
    private fun track(handler: String, rate: Int?, esds: Boolean = false): ByteArray {
        val btrt = when {
            rate == null -> byteArrayOf()
            esds -> box("esds", word(0) + byteArrayOf(3, 18, 0, 1, 0, 4, 13) + ByteArray(9) + word(rate))
            else -> box("btrt", word(32000) + word(50000000) + word(rate))
        }
        val stsd = box("stsd", word(0) + word(1) + box("avc1", ByteArray(78) + btrt))
        return box("trak", box("mdia", box("hdlr", ByteArray(8) + handler.toByteArray()) +
            box("minf", box("stbl", stsd))))
    }
    @Test fun readsOnlyTheVideoAverageFromMoovBeyondMediaData() {
        for ((rate, esds) in listOf(7890123 to false, 7654321 to true, null to false)) {
            val member = box("ftyp", ByteArray(12)) + box("mdat", ByteArray(200000)) +
                box("moov", track("soun", 192000) + track("vide", rate, esds))
            val actual = Mp4VideoRate.read(member.copyOf(256), member.size.toLong()) { at, n ->
                member.copyOfRange(at.toInt(), at.toInt() + n)
            }
            assertEquals(rate?.toLong() ?: 0L, actual)
        }
    }
}

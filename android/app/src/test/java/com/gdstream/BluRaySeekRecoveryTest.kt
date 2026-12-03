package com.gdstream

import android.net.Uri
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException
import androidx.media3.datasource.TransferListener
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class BluRaySeekRecoveryTest {
    private val timeUs = 2_603_919_000L
    private val target = BluRayPoint(2_603_400_000, 10_848_465_552)
    private val early = BluRayPoint(4_080_355, 7_191_000)
    private val points = listOf(BluRayPoint(0, 0), early, target, BluRayPoint(timeUs + 800_000, target.position + 188))

    @Test fun failedOpenReusesTheIdenticalDataSpecOrReturnsARetryableError() {
        val spec = DataSpec.Builder().setUri("http://localhost/movie.m2ts").setPosition(target.position).build()
        for (recover in listOf(true, false)) {
            val calls = mutableListOf<DataSpec>()
            var closes = 0
            val upstream = object : DataSource {
                override fun open(dataSpec: DataSpec): Long {
                    calls += dataSpec
                    if (recover && calls.size == 2) return 188
                    throw InvalidResponseCodeException(502, "Bad Gateway", null, emptyMap(), dataSpec, byteArrayOf())
                }
                override fun read(buffer: ByteArray, offset: Int, length: Int): Int = error("no body yet")
                override fun close() { closes++ }
                override fun getUri(): Uri = spec.uri
                override fun addTransferListener(listener: TransferListener) {}
            }
            val source = BluRaySeekDataSource(upstream)
            try {
                if (recover) assertEquals(188L, source.open(spec))
                else {
                    val error = assertThrows(BluRaySeekException::class.java) { source.open(spec) }
                    assertEquals(502, (error.cause as InvalidResponseCodeException).responseCode)
                }
                assertEquals(2, calls.size)
                assertTrue(calls.all { it === spec })
                assertEquals(1, closes)
            } finally { source.close() }
        }
    }

    @Test fun staleRetryRedirectsBeforePacketsThenAllowsOrdinaryBodyContinuationAndBackwardSeek() {
        val seek = BluRayClpiSeek(points)
        assertEquals(target, seek.begin(early.position, timeUs))
        assertEquals(target.position, seek.requiredReopen(early.position))
        assertNull(seek.requiredReopen(target.position))
        assertNull(seek.requiredReopen(target.position + 188))
        assertEquals(early, seek.begin(target.position, early.timeUs))
        assertEquals(early.position, seek.requiredReopen(target.position))
        assertNull(seek.requiredReopen(early.position))
    }

    @Test fun staleIndexOrRepeatedWrongOpenFailsBeforeReading() {
        val missing = BluRayClpiSeek(points.take(2))
        missing.begin(early.position, timeUs)
        assertThrows(BluRaySeekException::class.java) { missing.requiredReopen(early.position) }
        val seek = BluRayClpiSeek(points)
        seek.begin(early.position, timeUs)
        assertEquals(target.position, seek.requiredReopen(early.position))
        assertThrows(BluRaySeekException::class.java) { seek.requiredReopen(early.position) }
    }
}

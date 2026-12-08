package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.Timeline
import androidx.media3.exoplayer.LoadControl
import androidx.media3.exoplayer.analytics.PlayerId
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.upstream.Allocation
import androidx.media3.exoplayer.upstream.DefaultAllocator
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class HighBitrateLoadControlTest {
    private val id = PlayerId("disc")
    private fun at(ms: Long, rebuffer: Boolean = false, speed: Float = 1f) = LoadControl.Parameters(
        id, Timeline.EMPTY, MediaSource.MediaPeriodId("clip"), 38_550_000L, ms * 1000, speed,
        true, rebuffer, C.TIME_UNSET, C.TIME_UNSET
    )

    @Test fun fullAllocatorStillReadsForStarvedRenderersAndPermitsStartupAtBothLimits() {
        val mib = 1024 * 1024
        val heap = 512L * mib
        val target = BluRayBufferBudget.bytes(heap)
        assertEquals(96 * mib, target)
        val allocator = DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE)
        val control = BluRayBufferBudget.create(allocator, heap)
        control.onPrepared(id)
        val blocks = ArrayList<Allocation>()
        try {
            for (bytes in listOf(80 * mib, target, 112 * mib)) {
                while (allocator.totalBytesAllocated < bytes) blocks.add(allocator.allocate())
                for (rebuffer in listOf(false, true)) for (ms in listOf(0L, 499L, 900L, 2499L, 4999L)) {
                    val params = at(ms, rebuffer)
                    val load = control.shouldContinueLoading(params)
                    val start = control.shouldStartPlayback(params)
                    assertTrue("Neither reading nor ready at bytes=$bytes time=$ms rebuffer=$rebuffer", load || start)
                    assertEquals(bytes < 112 * mib, load)
                    if (bytes >= target) assertTrue(start)
                }
            }
        } finally {
            blocks.forEach(allocator::release)
            control.onReleased(id)
        }
    }

    @Test fun usesPlayableTimeForStartupRebufferAndTheUhdReservoir() {
        val control = BluRayBufferBudget.create(DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE), 512L shl 20)
        control.onPrepared(id)
        try {
            assertFalse(control.shouldStartPlayback(at(2499)))
            assertTrue(control.shouldStartPlayback(at(2500)))
            assertFalse(control.shouldStartPlayback(at(4999, true)))
            assertTrue(control.shouldStartPlayback(at(5000, true)))
            assertTrue(control.shouldContinueLoading(at(14999)))
            assertFalse(control.shouldContinueLoading(at(30000)))
            assertFalse(control.shouldContinueLoading(at(16000)))
            assertTrue(control.shouldContinueLoading(at(14999)))
            assertTrue(control.shouldContinueLoading(at(24000, speed = 2f)))
            assertTrue(control.shouldStartPlayback(at(10000, true, 2f)))
            // Even if playout speed makes the time floor exceed the normal 30-second maximum.
            val fast = at(30_000, true, 8f)
            assertFalse(control.shouldStartPlayback(fast))
            assertTrue(control.shouldContinueLoading(fast))
        } finally { control.onReleased(id) }
    }
}

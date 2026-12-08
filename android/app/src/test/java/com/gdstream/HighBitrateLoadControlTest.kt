package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.Timeline
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.LoadControl
import androidx.media3.exoplayer.analytics.PlayerId
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.upstream.DefaultAllocator
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class HighBitrateLoadControlTest {
    @Test fun bluRayAllocatorStopsAnAudioStarvedLoadAtItsBudgetAndAllowsVideoToStart() {
        val heap = 256L * 1024 * 1024
        val segment = C.DEFAULT_BUFFER_SEGMENT_SIZE
        val allocator = DefaultAllocator(true, segment)
        val control = BluRayBufferBudget.create(allocator, heap)
        val id = PlayerId("bluray")
        val params = LoadControl.Parameters(id, Timeline.EMPTY, MediaSource.MediaPeriodId("video"), 0L,
            900_000L, 1f, true, true, C.TIME_UNSET, C.TIME_UNSET)
        control.onPrepared(id)
        val blocks = ArrayList<androidx.media3.exoplayer.upstream.Allocation>()
        try {
            assertTrue(control.shouldContinueLoading(params))
            while (allocator.totalBytesAllocated < BluRayBufferBudget.bytes(heap)) blocks.add(allocator.allocate())
            assertFalse(control.shouldContinueLoading(params))
            assertTrue(control.shouldStartPlayback(params))
            assertTrue(allocator.totalBytesAllocated <= BluRayBufferBudget.bytes(heap) + segment)
            assertTrue(BluRayBufferBudget.bytes(2L shl 30) <= 80 * 1024 * 1024)
        } finally {
            blocks.forEach { allocator.release(it) }
            control.onReleased(id)
        }
    }

    @Test fun reachingTheByteTargetCannotStarveStartupOrRebuffer() {
        // A single allocation crosses the test target, reproducing the same decision
        // as a large remux without allocating a disc-sized sample queue.
        val allocator = DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE)
        val control = DefaultLoadControl.Builder()
            .setAllocator(allocator)
            .setTargetBufferBytes(C.DEFAULT_BUFFER_SEGMENT_SIZE)
            .setPrioritizeTimeOverSizeThresholds(true)
            .setBufferDurationsMs(9000, 18000, 2500, 5000)
            .build()
        val id = PlayerId("disc")
        control.onPrepared(id)
        fun at(ms: Long, rebuffer: Boolean = false) = LoadControl.Parameters(
            id, Timeline.EMPTY, MediaSource.MediaPeriodId("disc"), 0L, ms * 1000, 1f,
            true, rebuffer, C.TIME_UNSET, C.TIME_UNSET
        )
        val block = allocator.allocate()
        try {
            assertTrue(control.shouldContinueLoading(at(100)))
            assertFalse(control.shouldStartPlayback(at(100)))
            assertTrue(control.shouldStartPlayback(at(2500)))
            assertTrue(control.shouldContinueLoading(at(4999, true)))
            assertFalse(control.shouldStartPlayback(at(4999, true)))
            assertTrue(control.shouldStartPlayback(at(5000, true)))
            assertFalse(control.shouldContinueLoading(at(9000)))
        } finally {
            allocator.release(block)
            control.onReleased(id)
        }
    }
}

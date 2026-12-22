package com.gdstream

import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.LoadControl
import androidx.media3.exoplayer.upstream.DefaultAllocator

internal object BluRayBufferBudget {
    private const val MIB = 1024 * 1024
    fun bytes(heap: Long) = (heap * 3 / 16).coerceIn(32L * MIB, 96L * MIB).toInt()

    fun create(allocator: DefaultAllocator, heap: Long): DefaultLoadControl {
        val target = bytes(heap)
        // Interleaving can fill the allocator while one selected renderer still needs input.
        // Give it bounded headroom past the startup target, including during a track re-seek.
        val ceiling = target + target / 6
        return object : DefaultLoadControl(allocator, 15_000, 30_000, 2_500, 5_000, target, true, 0, false) {
            private var reportedPressure = false

            override fun shouldContinueLoading(parameters: LoadControl.Parameters): Boolean {
                val used = allocator.totalBytesAllocated
                if (used >= target && parameters.bufferedDurationUs < 500_000 && !reportedPressure) {
                    reportedPressure = true
                    DebugLogger.logDeferred("ISO_BUFFER_PRESSURE", "allocated=$used ceiling=$ceiling bufferedUs=${parameters.bufferedDurationUs}")
                } else if (parameters.bufferedDurationUs >= 5_000_000) {
                    reportedPressure = false
                }
                return used < ceiling && (super.shouldContinueLoading(parameters) || !shouldStartPlayback(parameters))
            }

            override fun shouldStartPlayback(parameters: LoadControl.Parameters): Boolean =
                allocator.totalBytesAllocated >= target || super.shouldStartPlayback(parameters)
        }
    }
}

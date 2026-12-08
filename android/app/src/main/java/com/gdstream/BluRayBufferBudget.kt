package com.gdstream

import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.upstream.DefaultAllocator

internal object BluRayBufferBudget {
    private const val MIB = 1024 * 1024
    fun bytes(heap: Long) = (heap / 6).coerceIn(40L * MIB, 80L * MIB).toInt()

    // At 80 Mbps the rebuffer floor requires ~25 MB. Leave room for packet bursts
    // and interleaved tracks, and let playback start at the byte ceiling.
    fun create(allocator: DefaultAllocator, heap: Long): DefaultLoadControl = DefaultLoadControl.Builder()
        .setAllocator(allocator)
        .setBufferDurationsMs(3500, 9000, 1500, 2500)
        .setTargetBufferBytes(bytes(heap))
        .setPrioritizeTimeOverSizeThresholds(false)
        .build()
}

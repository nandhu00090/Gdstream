package com.gdstream

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicInteger

/** One sink writes, one worker reads. Volatile cursors publish complete slots and
 * prevent reuse until the consumer returns. No allocations or waits on queueInput. */
internal class CaptionPcm(capacity: Int = 48) {
    class Slot {
        val bytes: ByteBuffer = ByteBuffer.allocate(16384).order(ByteOrder.nativeOrder())
        var rate = 0
        var channels = 0
        var floating = false
        var epoch = 0
    }
    private val slots = Array(capacity) { Slot() }
    @Volatile private var read = 0
    @Volatile private var write = 0
    val epoch = AtomicInteger()

    fun offer(input: ByteBuffer, rate: Int, channels: Int, floating: Boolean) {
        if (rate !in 8000..384000 || channels !in 1..32) return
        val frame = channels * if (floating) 4 else 2
        val original = input.position()
        val generation = epoch.get()
        try {
            while (input.remaining() >= frame) {
                val next = (write + 1) % slots.size
                if (next == read) {
                    // Discard the stale backlog after overload instead of captioning late.
                    epoch.incrementAndGet()
                    return
                }
                val slot = slots[write]
                val bytes = slot.bytes
                val n = minOf(input.remaining(), bytes.capacity()) / frame * frame
                input.get(bytes.array(), bytes.arrayOffset(), n)
                bytes.clear()
                bytes.limit(n)
                slot.rate = rate
                slot.channels = channels
                slot.floating = floating
                slot.epoch = generation
                write = next
            }
        } finally {
            input.position(original)
        }
    }

    fun consume(block: (Slot) -> Unit): Boolean {
        if (read == write) return false
        val slot = slots[read]
        if (slot.epoch == epoch.get()) block(slot)
        read = (read + 1) % slots.size
        return true
    }
}

/** Integrate each input frame over the output sample period. Carry fractional
 * weights across packets, including at 44.1 kHz. Emit 40 ms TinyASR frames. */
internal class CaptionResampler(private val push: (FloatArray, Int) -> Unit) {
    private val pcm = FloatArray(640)
    private var count = 0
    private var weight = 0
    private var sum = 0f

    fun accept(slot: CaptionPcm.Slot) = accept(slot.bytes, slot.rate, slot.channels, slot.floating)

    fun accept(bytes: ByteBuffer, rate: Int, channels: Int, floating: Boolean) {
        require(rate in 8000..384000 && channels in 1..32)
        require(bytes.remaining() % (channels * if (floating) 4 else 2) == 0)
        while (bytes.hasRemaining()) {
            var mono = 0f
            repeat(channels) {
                mono += if (floating) bytes.float else bytes.short / 32768f
            }
            mono = if (mono.isFinite()) (mono / channels).coerceIn(-1f, 1f) else 0f
            var left = 16000
            while (left > 0) {
                val take = minOf(left, rate - weight)
                sum += take * mono
                weight += take
                left -= take
                if (weight == rate) {
                    pcm[count++] = sum / weight
                    weight = 0
                    sum = 0f
                    if (count == pcm.size) drain()
                }
            }
        }
    }

    fun drain() {
        if (count > 0) push(pcm, count)
        count = 0
    }
}

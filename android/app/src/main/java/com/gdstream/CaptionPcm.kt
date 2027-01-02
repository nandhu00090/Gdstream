package com.gdstream

import android.media.AudioFormat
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
    @Volatile var offered = 0L
        private set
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
                offered++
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

/** Standard Android positional order is FL, FR, FC, LFE, then surrounds.
 * When a mask is missing, assume 5.0 for five channels and LFE for six or more. */
internal class CaptionMix(val channels: Int, val mask: Int) {
    private val fronts = AudioFormat.CHANNEL_OUT_FRONT_LEFT or AudioFormat.CHANNEL_OUT_FRONT_RIGHT or
        AudioFormat.CHANNEL_OUT_FRONT_CENTER
    private val positional = mask != 0 && Integer.bitCount(mask) == channels
    private val dialogue = channels >= 5 && (!positional || mask and fronts == fronts)
    private val lfe = if (positional) mask and AudioFormat.CHANNEL_OUT_LOW_FREQUENCY != 0 else channels >= 6
    val mode = when {
        !dialogue -> "${channels}ch/average"
        lfe -> "${channels - 1}.1/center"
        else -> "$channels.0/center"
    }
    private val gain = FloatArray(channels) { i ->
        when {
            !dialogue -> 1f / channels
            i == 2 -> 0.75f
            i < 2 -> 0.12f
            i == 3 && lfe -> 0f
            else -> 0.03f / (channels - if (lfe) 4 else 3)
        }
    }

    fun mono(bytes: ByteBuffer, floating: Boolean): Float {
        var sum = 0f
        for (weight in gain) {
            val sample = if (floating) bytes.float else bytes.short / 32768f
            if (sample.isFinite()) sum += sample * weight
        }
        return sum.coerceIn(-1f, 1f)
    }
}

/** Integrate each input frame over the output sample period. Carry fractional
 * weights across packets, including at 44.1 kHz. Emit 40 ms TinyASR frames. */
internal class CaptionResampler(private val push: (FloatArray, Int) -> Unit) {
    private val pcm = FloatArray(640)
    private var count = 0
    private var weight = 0
    private var sum = 0f
    private var previousInput = 0f
    private var previousOutput = 0f
    private var mix: CaptionMix? = null
    val mode get() = mix?.mode ?: "pending"

    // First-order 100 Hz high-pass at 16 kHz. Carry filter history across
    // decoder buffers and reset it with the resampler on a PTS discontinuity.
    private fun filter(input: Float): Float {
        val output = 0.98074f * (input - previousInput) + 0.96148f * previousOutput
        previousInput = input
        previousOutput = output
        return output.coerceIn(-1f, 1f)
    }

    fun accept(slot: CaptionPcm.Slot) = accept(slot.bytes, slot.rate, slot.channels, slot.floating)

    fun accept(bytes: ByteBuffer, rate: Int, channels: Int, floating: Boolean, mask: Int = 0) {
        require(rate in 8000..384000 && channels in 1..32)
        require(bytes.remaining() % (channels * if (floating) 4 else 2) == 0)
        val layout = mix?.takeIf { it.channels == channels && it.mask == mask }
            ?: CaptionMix(channels, mask).also { mix = it }
        while (bytes.hasRemaining()) {
            val mono = layout.mono(bytes, floating)
            var left = 16000
            while (left > 0) {
                val take = minOf(left, rate - weight)
                sum += take * mono
                weight += take
                left -= take
                if (weight == rate) {
                    pcm[count++] = filter(sum / weight)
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

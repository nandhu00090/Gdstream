package com.gdstream

import android.content.Context
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.ChannelMixingAudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import java.nio.ByteBuffer
import java.util.WeakHashMap
import kotlin.math.*

internal object PcmBoost {
    fun multiplier(percent: Int) = 10.0.pow((percent.coerceIn(100, 200) - 100) * 0.14 / 20).toFloat()
    // Precompute the same soft knee once. Linear interpolation avoids a tanh
    // per clipped sample and keeps the error below one PCM16 quantization step.
    private const val STEPS = 4096
    private val knee = FloatArray(STEPS + 1) { i ->
        0.85f + 0.15f * tanh(i.toFloat() / (STEPS * 0.15f))
    }

    fun limit(sample: Float): Float {
        if (sample.isNaN()) return 0f
        val magnitude = abs(sample)
        if (magnitude <= 0.85f) return sample
        val scaled = (magnitude - 0.85f) * STEPS
        if (scaled >= STEPS) return if (sample < 0f) -1f else 1f
        val index = scaled.toInt()
        val peak = knee[index] + (knee[index + 1] - knee[index]) * (scaled - index)
        return if (sample < 0f) -peak else peak
    }
}

// Keep the processor in the chain for live boost changes. At unity the decoder
// owns the original buffer until the sink drains it, including partial writes.
internal class PcmHandoff {
    private var pending: ByteBuffer? = null
    fun borrow(input: ByteBuffer, gain: Float): Boolean {
        if (gain != 1f) return false
        pending = input
        return true
    }
    fun drain(): ByteBuffer? = pending.also { pending = null }
    fun hasRemaining() = pending?.hasRemaining() == true
}

internal class OnyxGainAudioProcessor(private val external: Boolean, private val owner: Any? = null) : BaseAudioProcessor() {
    private val handoff = PcmHandoff()
    @Volatile private var configured = AudioFormat.NOT_SET

    override fun onConfigure(input: AudioFormat): AudioFormat {
        if (input.encoding != C.ENCODING_PCM_16BIT && input.encoding != C.ENCODING_PCM_FLOAT)
            throw AudioProcessor.UnhandledAudioFormatException(input)
        return input
    }

    override fun onFlush() {
        CaptionTap.forSink(owner, external)?.epoch?.incrementAndGet()
        handoff.drain()
        configured = inputAudioFormat
        log()
    }
    override fun onReset() { configured = AudioFormat.NOT_SET }

    override fun queueInput(input: ByteBuffer) {
        if (!input.hasRemaining()) return
        CaptionTap.forSink(owner, external)?.offer(input, inputAudioFormat.sampleRate,
            inputAudioFormat.channelCount, inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT)
        val gain = multiplier
        if (handoff.borrow(input, gain)) return
        // BaseAudioProcessor retains the direct output across buffers.
        val output = replaceOutputBuffer(input.remaining())
        if (inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT) {
            while (input.hasRemaining()) output.putFloat(PcmBoost.limit(input.float * gain))
        } else {
            val normalizedGain = gain / 32768f
            while (input.hasRemaining()) {
                val sample = PcmBoost.limit(input.short * normalizedGain)
                output.putShort((sample * 32768f).roundToInt().coerceIn(-32768, 32767).toShort())
            }
        }
        output.flip()
    }

    override fun getOutput(): ByteBuffer = handoff.drain() ?: super.getOutput()

    override fun isEnded() = super.isEnded() && !handoff.hasRemaining()

    private fun log() {
        val fmt = configured
        if (fmt == AudioFormat.NOT_SET) return
        DebugLogger.logDeferred("PCM_BOOST", "boostPercent=$percent gainMultiplier=$multiplier gainDb=${(percent-100)*0.14} " +
            "pcmEncoding=${fmt.encoding} channels=${fmt.channelCount} sampleRate=${fmt.sampleRate} " +
            "isExternalAudio=$external processorActive=${percent > 100}")
    }

    companion object {
        @Volatile private var percent = 100
        @Volatile private var multiplier = 1f
        private val processors = WeakHashMap<OnyxGainAudioProcessor, Unit>()

        @Synchronized fun setLevel(level: Double) {
            val next = (100 * level).roundToInt().coerceIn(100, 200)
            if (next == percent) return
            percent = next
            multiplier = PcmBoost.multiplier(next)
            processors.keys.toList().forEach { it.log() }
        }

        // Ordinary stereo retains 31,200 frames of PCM at 48 kHz.
        internal const val PCM_MIN_US = 650_000
        internal const val PCM_MAX_US = 900_000

        @JvmStatic fun createSink(context: Context, playbackParams: Boolean, external: Boolean, owner: Any): AudioSink {
            val gain = OnyxGainAudioProcessor(external, owner)
            synchronized(this) { processors[gain] = Unit }
            val route = OnyxAudioRoute(context.applicationContext)
            val mixer = ChannelMixingAudioProcessor()
            val buffers = PcmBufferPolicy()
            val sink = DefaultAudioSink.Builder(context).setEnableFloatOutput(false)
                .setAudioTrackProvider(route.provider)
                .setAudioTrackBufferSizeProvider(buffers)
                .setEnableAudioTrackPlaybackParams(playbackParams)
                .setAudioProcessors(arrayOf(mixer, gain)).build()
            return OnyxPcmSink(sink, route, mixer, buffers)
        }
    }
}

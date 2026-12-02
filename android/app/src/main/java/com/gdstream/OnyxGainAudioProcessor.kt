package com.gdstream

import android.content.Context
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.exoplayer.audio.AudioOffloadSupport
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer
import java.util.WeakHashMap
import kotlin.math.*

internal object PcmBoost {
    fun multiplier(percent: Int) = 10.0.pow((percent.coerceIn(100, 200) - 100) * 0.14 / 20).toFloat()
    fun limit(sample: Float): Float {
        if (sample.isNaN()) return 0f
        val magnitude = abs(sample)
        if (magnitude <= 0.85f) return sample
        val peak = 0.85f + 0.15f * tanh((magnitude - 0.85f) / 0.15f)
        return if (sample < 0f) -peak else peak
    }
}

internal class OnyxGainAudioProcessor(private val external: Boolean) : BaseAudioProcessor() {
    private var borrowed = AudioProcessor.EMPTY_BUFFER
    private var reportFormat = true
    @Volatile private var configured = AudioFormat.NOT_SET

    override fun onConfigure(input: AudioFormat): AudioFormat {
        if (input.encoding != C.ENCODING_PCM_16BIT && input.encoding != C.ENCODING_PCM_FLOAT)
            throw AudioProcessor.UnhandledAudioFormatException(input)
        return input
    }

    override fun onFlush() {
        borrowed = AudioProcessor.EMPTY_BUFFER
        configured = inputAudioFormat
        reportFormat = true
    }
    override fun onReset() { configured = AudioFormat.NOT_SET }

    override fun queueInput(input: ByteBuffer) {
        if (!input.hasRemaining()) return
        if (reportFormat) {
            reportFormat = false
            log()
        }
        val gain = multiplier
        if (gain == 1f) {
            // Keep the processor in the chain for live changes, without copying or touching samples.
            // Share its position too: the decoder retains ownership until the sink drains it.
            borrowed = input
            return
        }
        val output = replaceOutputBuffer(input.remaining())
        if (inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT) {
            while (input.hasRemaining()) output.putFloat(PcmBoost.limit(input.float * gain))
        } else {
            while (input.hasRemaining()) {
                val sample = PcmBoost.limit(input.short * (gain / 32768f))
                output.putShort((sample * 32768f).roundToInt().coerceIn(-32768, 32767).toShort())
            }
        }
        output.flip()
    }

    override fun getOutput(): ByteBuffer = if (borrowed.hasRemaining()) borrowed.also {
        borrowed = AudioProcessor.EMPTY_BUFFER
    } else super.getOutput()

    override fun isEnded() = super.isEnded() && !borrowed.hasRemaining()

    private fun log() {
        val fmt = configured
        if (fmt == AudioFormat.NOT_SET) return
        DebugLogger.log("PCM_BOOST", "boostPercent=$percent gainMultiplier=$multiplier gainDb=${(percent-100)*0.14} " +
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

        @JvmStatic fun createSink(context: Context, playbackParams: Boolean, external: Boolean): AudioSink {
            val gain = OnyxGainAudioProcessor(external)
            synchronized(this) { processors[gain] = Unit }
            val sink = DefaultAudioSink.Builder(context).setEnableFloatOutput(false)
                .setEnableAudioTrackPlaybackParams(playbackParams).setAudioProcessors(arrayOf(gain)).build()
            // Decoders must produce PCM even on a passthrough-capable HDMI route. A later
            // slider change can then take effect without restarting playback.
            return object : ForwardingAudioSink(sink) {
                override fun getFormatSupport(format: Format) = if (format.sampleMimeType == MimeTypes.AUDIO_RAW)
                    super.getFormatSupport(format) else AudioSink.SINK_FORMAT_UNSUPPORTED
                override fun supportsFormat(format: Format) = getFormatSupport(format) != AudioSink.SINK_FORMAT_UNSUPPORTED
                override fun getFormatOffloadSupport(format: Format) = AudioOffloadSupport.DEFAULT_UNSUPPORTED
            }
        }
    }
}

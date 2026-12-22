package com.gdstream

import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.exoplayer.audio.AudioOffloadSupport
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessingPipeline
import androidx.media3.common.audio.ChannelMixingAudioProcessor
import com.google.common.collect.ImmutableList
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.nio.ByteBuffer
import java.nio.ByteOrder

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class OnyxGainAudioProcessorTest {
    @Test fun bufferSizeUsesFinalPcmFrameWidthAndResetsOnTrackChange() {
        val policy = PcmBufferPolicy()
        fun frames(bytes: Int) = policy.getBufferSizeInBytes(4096, C.ENCODING_PCM_16BIT,
            androidx.media3.exoplayer.audio.DefaultAudioSink.OUTPUT_MODE_PCM, bytes, 48_000, -1, 1.0) / bytes
        policy.select(8, MimeTypes.AUDIO_TRUEHD)
        assertEquals(72_000, frames(4))
        assertEquals(72_000, frames(16))
        policy.select(2, MimeTypes.AUDIO_DTS_HD)
        assertEquals(72_000, frames(4))
        policy.select(2, null)
        assertEquals(31_200, frames(4))
    }

    @Test fun channelMixerPreservesFrameCountAndDialogueBeforeGain() {
        for (channels in listOf(6, 8)) {
            val mixer = ChannelMixingAudioProcessor()
            mixer.putChannelMixingMatrix(PcmOutput.matrix(channels, true))
            val chain = AudioProcessingPipeline(ImmutableList.of(mixer, OnyxGainAudioProcessor(false)))
            val output = chain.configure(AudioFormat(48000, channels, C.ENCODING_PCM_16BIT))
            assertEquals(2, output.channelCount)
            assertEquals(48000, output.sampleRate)
            chain.flush()
            val input = ByteBuffer.allocateDirect(2 * channels * 3).order(ByteOrder.nativeOrder())
            // Three frames: isolated center, left rear, then every channel in phase.
            for (channel in listOf(2, 4, -1)) {
                repeat(channels) { input.putShort(if (channel == -1 || channel == it) Short.MAX_VALUE else 0) }
            }
            input.flip()
            chain.queueInput(input)
            val stereo = chain.output
            assertEquals(12, stereo.remaining())
            val center = stereo.short
            assertTrue(center > 0)
            assertEquals(center, stereo.short)
            assertTrue(stereo.short > 0)
            assertEquals(0, stereo.short.toInt())
            repeat(2) { assertTrue(stereo.short >= 32765) }
            assertFalse(input.hasRemaining())
            chain.queueEndOfStream()
            // Pull once to propagate end-of-stream from the mixer to the gain stage.
            assertFalse(chain.output.hasRemaining())
            assertTrue(chain.isEnded)
        }
    }

    @Test fun routingChangesRebuildOnlyTheSinkAtTheNextBufferAndKeepItsTimestamp() {
        val calls = mutableListOf<String>()
        val route = object : PcmRoute {
            var bluetooth = false
            override var changed = false
            override fun stereo(channels: Int, attributes: AudioAttributes?): Boolean {
                changed = false
                return bluetooth
            }
            override fun detach() { calls.add("detach") }
        }
        val mixer = ChannelMixingAudioProcessor()
        val delegate = java.lang.reflect.Proxy.newProxyInstance(AudioSink::class.java.classLoader,
            arrayOf(AudioSink::class.java)) { _, method, args ->
            when (method.name) {
                "getAudioAttributes" -> AudioAttributes.DEFAULT
                "configure" -> {
                    val input = AudioFormat(48000, 8, C.ENCODING_PCM_16BIT)
                    val mixed = mixer.configure(input)
                    calls.add("configure:" + if (mixer.isActive) mixed.channelCount else 8)
                    mixer.flush()
                }
                "handleBuffer" -> { calls.add("pcm:" + args[1]); true }
                "flush", "release" -> calls.add(method.name)
                else -> error(method.name)
            }
        } as AudioSink
        val sink = OnyxPcmSink(delegate, route, mixer)
        val pcm = Format.Builder().setSampleMimeType(MimeTypes.AUDIO_RAW)
            .setSampleRate(48000).setChannelCount(8).setPcmEncoding(C.ENCODING_PCM_16BIT).build()
        val encoded = pcm.buildUpon().setSampleMimeType(MimeTypes.AUDIO_TRUEHD).build()
        assertFalse(sink.supportsFormat(encoded))
        assertSame(AudioOffloadSupport.DEFAULT_UNSUPPORTED, sink.getFormatOffloadSupport(encoded))
        sink.configure(pcm, 0, null)
        for ((time, bluetooth) in listOf(true, true, false).withIndex()) {
            route.bluetooth = bluetooth
            route.changed = true
            assertTrue(sink.handleBuffer(ByteBuffer.allocateDirect(16), time * 1000L, 1))
        }
        sink.release()
        assertEquals(listOf("configure:8", "detach", "flush", "configure:2", "pcm:0", "pcm:1000",
            "detach", "flush", "configure:8", "pcm:2000", "detach", "release"), calls)
    }

    @Test fun gainAndSoftKneeAreSymmetricAndBounded() {
        assertEquals(1f, PcmBoost.multiplier(100), 0f)
        assertEquals(2.23872f, PcmBoost.multiplier(150), 0.0001f)
        assertEquals(5.01187f, PcmBoost.multiplier(200), 0.0001f)
        assertEquals(0.85f, PcmBoost.limit(0.85f), 0f)
        assertEquals(0.8501f, PcmBoost.limit(0.8501f), 0.000001f)
        var last = 0f
        for (step in 1..600) {
            val peak = PcmBoost.limit(step / 100f)
            assertTrue(peak in last..1f)
            assertEquals(-peak, PcmBoost.limit(-step / 100f), 0f)
            last = peak
        }
    }

    @Test fun unityRetainsDecoderBufferUntilTheSinkConsumesTheLastSample() {
        val chain = AudioProcessingPipeline(ImmutableList.of(OnyxGainAudioProcessor(false)))
        chain.configure(AudioFormat(48000, 1, C.ENCODING_PCM_16BIT))
        chain.flush()
        val input = ByteBuffer.allocateDirect(4).order(ByteOrder.nativeOrder())
        input.putShort(555).putShort(-777).flip()
        chain.queueInput(input)
        assertEquals(555, chain.output.short.toInt())
        assertEquals(2, input.remaining())
        chain.queueInput(input)
        assertEquals(-777, chain.output.short.toInt())
        assertFalse(input.hasRemaining())
        chain.queueEndOfStream()
        assertTrue(chain.isEnded)
    }

    @Test fun internalAndExternalApplyLiveGainTo16BitAndFloat() {
        try {
            for (external in listOf(false, true)) {
                for (encoding in listOf(C.ENCODING_PCM_16BIT, C.ENCODING_PCM_FLOAT)) {
                    val processor = OnyxGainAudioProcessor(external)
                    processor.configure(AudioFormat(48000, 2, encoding))
                    processor.flush()
                    for (level in listOf(1.0, 2.0, 1.0)) {
                        OnyxGainAudioProcessor.setLevel(level)
                        val input = ByteBuffer.allocateDirect(8).order(ByteOrder.nativeOrder())
                        if (encoding == C.ENCODING_PCM_16BIT) input.putShort(2048).putShort(-2048)
                        else input.putFloat(0.0625f).putFloat(-0.0625f)
                        input.flip()
                        processor.queueInput(input)
                        val output = processor.output
                        if (level == 1.0) assertSame(input, output)
                        val expected = 0.0625f * PcmBoost.multiplier((level * 100).toInt())
                        for (sign in listOf(1, -1)) {
                            val value = if (encoding == C.ENCODING_PCM_16BIT) output.short / 32768f else output.float
                            assertEquals(sign * expected, value, 1f / 32768)
                        }
                        assertFalse(output.hasRemaining())
                        assertFalse(input.hasRemaining())
                    }
                    processor.queueEndOfStream()
                    assertTrue(processor.isEnded)
                }
            }
        } finally { OnyxGainAudioProcessor.setLevel(1.0) }
    }
}

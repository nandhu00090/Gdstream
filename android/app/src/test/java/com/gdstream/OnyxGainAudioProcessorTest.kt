package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessingPipeline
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

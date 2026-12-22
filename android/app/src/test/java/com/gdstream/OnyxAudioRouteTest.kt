package com.gdstream

import android.media.AudioDeviceInfo
import androidx.media3.common.MimeTypes
import org.junit.Assert.*
import org.junit.Test

class OnyxAudioRouteTest {
    @Test fun losslessAndSurroundPcmRetainHeadroomAfterStereoDownmix() {
        assertTrue(PcmBufferPolicy.needsHeadroom(2, MimeTypes.AUDIO_TRUEHD))
        assertTrue(PcmBufferPolicy.needsHeadroom(2, MimeTypes.AUDIO_DTS_HD))
        for (channels in listOf(6, 8)) assertTrue(PcmBufferPolicy.needsHeadroom(channels, null))
        assertFalse(PcmBufferPolicy.needsHeadroom(2, null))
        assertFalse(PcmBufferPolicy.needsHeadroom(2, MimeTypes.AUDIO_AAC))
        assertEquals(72_000L, PcmBufferPolicy.SURROUND_MIN_US * 48_000L / 1_000_000)
        assertEquals(96_000L, PcmBufferPolicy.SURROUND_MAX_US * 48_000L / 1_000_000)
    }

    @Test fun unityHandsOffTheDecoderSliceWithoutReadingOrCopying() {
        val handoff = PcmHandoff()
        for (level in listOf(50, 100)) {
            val gain = PcmBoost.multiplier(level)
            val input = java.nio.ByteBuffer.allocateDirect(16).apply { position(4); limit(12) }
            assertTrue(handoff.borrow(input, gain))
            assertEquals(4, input.position())
            assertSame(input, handoff.drain())
            assertNull(handoff.drain())
            input.getInt()
            assertEquals(4, input.remaining())
            assertTrue(handoff.borrow(input, gain))
            assertSame(input, handoff.drain())
            assertNull(handoff.drain())
            input.getInt()
            assertFalse(input.hasRemaining())
            assertFalse(handoff.borrow(input, PcmBoost.multiplier(101)))
        }
    }

    @Test fun interpolatedLimiterPreservesTheSoftKneeThroughTwoHundredPercent() {
        val peak = PcmBoost.multiplier(200)
        for (i in 0..32768) {
            val sample = i * peak / 32768f
            val expected = if (sample <= 0.85f) sample else 0.85f + 0.15f * kotlin.math.tanh((sample - 0.85f) / 0.15f)
            assertEquals(expected, PcmBoost.limit(sample), 0.000001f)
            assertEquals(-expected, PcmBoost.limit(-sample), 0.000001f)
        }
    }

    @Test fun viewportChangesPostOneInsetRefreshAfterAQuietFrameAndCancelOnDestroy() {
        val queue = mutableListOf<Runnable>()
        var applied = 0
        val viewport = ViewportRefresh({ queue.add(it) }, { queue.remove(it) }) { applied++ }
        repeat(4) { viewport.schedule() }
        assertEquals(1, queue.size)
        queue.removeAt(0).run()
        viewport.schedule()
        queue.removeAt(0).run()
        assertEquals(0, applied)
        queue.removeAt(0).run()
        assertEquals(1, applied)
        viewport.schedule()
        viewport.cancel()
        assertTrue(queue.isEmpty())
    }

    @Test fun stereoPcmHasHeadroomUnderDecoderAndScrollingLoad() {
        val framesAt48k = OnyxGainAudioProcessor.PCM_MIN_US * 48000L / 1_000_000
        assertEquals(31200L, framesAt48k)
        assertTrue(OnyxGainAudioProcessor.PCM_MAX_US in OnyxGainAudioProcessor.PCM_MIN_US..1_000_000)
    }

    @Test fun gridsRespectSmallHeapAndAbsoluteBitmapLimits() {
        assertEquals(16 shl 20, bitmapBudget(96, true))
        assertEquals(24 shl 20, bitmapBudget(512, true))
        assertEquals(96 shl 20, bitmapBudget(512, false))
    }

    @Test fun bluetoothAlwaysMixesSurroundEvenIfTheDeviceReportsEightChannels() {
        for (type in listOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER, AudioDeviceInfo.TYPE_BLE_BROADCAST)) {
            assertTrue(PcmOutput.bluetooth(type))
            for (count in 1..8)
                assertEquals(count > 2, PcmOutput.needsStereo(count, type, intArrayOf(2, 6, 8)))
        }
    }

    @Test fun stereoAndUnknownRoutesAreSafeAndCapablePcmRoutesCanReturnToSurround() {
        val hdmi = AudioDeviceInfo.TYPE_HDMI
        val supported = intArrayOf(2, 6, 8)
        assertFalse(PcmOutput.needsStereo(8, hdmi, supported))
        assertTrue(PcmOutput.needsStereo(8, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, supported))
        assertTrue(PcmOutput.needsStereo(8, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, intArrayOf(2)))
        assertTrue(PcmOutput.needsStereo(8, hdmi, intArrayOf()))
        assertTrue(PcmOutput.needsStereo(8, hdmi, intArrayOf(2, 6)))
        assertFalse(PcmOutput.needsStereo(6, hdmi, supported))
        for (count in 1..8) assertTrue(PcmOutput.matrix(count, false).isIdentity)
        for (count in 1..2) assertTrue(PcmOutput.matrix(count, true).isIdentity)
    }

    @Test fun onlyPcmCanBypassTheDecoders() {
        assertTrue(PcmOutput.accepts(MimeTypes.AUDIO_RAW))
        for (mime in listOf(null, MimeTypes.AUDIO_DTS, MimeTypes.AUDIO_DTS_HD, MimeTypes.AUDIO_TRUEHD,
            MimeTypes.AUDIO_AC3, MimeTypes.AUDIO_E_AC3, MimeTypes.AUDIO_E_AC3_JOC))
            assertFalse(PcmOutput.accepts(mime))
    }

    @Test fun surroundMatricesKeepCenterAndBassInBothEarsWithoutCrossingSides() {
        for (count in listOf(6, 8)) {
            val m = PcmOutput.matrix(count, true)
            assertEquals(2, m.outputChannelCount)
            assertEquals(count, m.inputChannelCount)
            for (ear in 0..1) {
                fun weight(channel: Int) = m.getMixingCoefficient(channel, ear)
                val front = weight(ear)
                assertTrue(front > 0)
                assertEquals(0f, weight(1 - ear), 0f)
                assertEquals(0.7071f, weight(2) / front, 0.0001f)
                assertEquals(0.3162f, weight(3) / front, 0.0001f)
                for (pair in 4 until count step 2) {
                    assertEquals(if (count == 6) 0.7071f else 0.5f, weight(pair + ear) / front, 0.0001f)
                    assertEquals(0f, weight(pair + 1 - ear), 0f)
                }
                assertEquals(1f, (0 until count).map(::weight).sum(), 0.000001f)
            }
        }
    }
}

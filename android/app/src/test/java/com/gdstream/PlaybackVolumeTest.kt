package com.gdstream

import org.junit.Assert.assertEquals
import org.junit.Test

class PlaybackVolumeTest {
    @Test fun separateSystemStepsFromPcmBoost() {
        for (percent in 0..200) {
            val level = percent / 100.0
            val volume = PlaybackVolume(level, 100)
            assertEquals(minOf(100, percent), volume.step)
            assertEquals(maxOf(1.0, level), volume.pcmLevel, 0.0)
        }
    }

    @Test fun repeatedDragsKeepPrecisionButHardwareChangesOverrideBoost() {
        for (level in listOf(0.42, 0.99, 1.01, 1.22, 1.23, 1.77, 2.0)) {
            val volume = PlaybackVolume(level, 15)
            assertEquals(level, PlaybackVolume.capture(volume.step, 15, volume).level, 0.0)
        }
        val boosted = PlaybackVolume(1.77, 15)
        assertEquals(14.0 / 15, PlaybackVolume.capture(14, 15, boosted).level, 0.0)
        assertEquals(1.0, PlaybackVolume.capture(30, 30, boosted).level, 0.0)
        assertEquals(0.4, PlaybackVolume.capture(6, 15, null).level, 0.0)
    }
}

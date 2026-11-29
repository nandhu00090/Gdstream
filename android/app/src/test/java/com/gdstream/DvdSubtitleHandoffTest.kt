package com.gdstream

import com.facebook.react.module.annotations.ReactModule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class DvdSubtitleHandoffTest {
    @Test fun nativeWindowReaderResolvesTheSameVaultThatListsTheTracksInReact() {
        // ReactInstance.getNativeModule(Class) returns null without this runtime name.
        val registration = SecurityVaultModule::class.java.getAnnotation(ReactModule::class.java)
        assertEquals("SecurityVault", registration?.name)
    }

    @Test fun seekUsesAbsolutePlaybackTimeAndSelectedTrackAgainstRelativeSpuTimes() {
        val source = DvdSpu.Source(byteArrayOf(), IntArray(16), 480)
        val cue = DvdSpu.Cue(2, 500_000L, 1_500_000L, source)
        val window = DvdSubtitleWindow(300_000_000L, 302_000_000L, listOf(cue))
        assertSame(cue, window.cueAt(2, 300_500_000L))
        assertNull(window.cueAt(0, 300_500_000L))
        assertNull(window.cueAt(2, 301_500_000L))
        assertNull(window.cueAt(2, 500_000L))
    }
}

package com.gdstream

import android.app.NotificationManager
import android.media.AudioManager
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class IntroSoundPolicyTest {
    private fun eligible(
        mode: Int = AudioManager.RINGER_MODE_NORMAL,
        volume: Int = 1,
        filter: Int = NotificationManager.INTERRUPTION_FILTER_ALL
    ) = shouldPlayIntroSound(mode, volume, filter)

    @Test fun normalRingerAllowsAudibleMedia() {
        assertTrue(eligible())
        assertTrue(eligible(filter = NotificationManager.INTERRUPTION_FILTER_UNKNOWN))
    }

    @Test fun silentAndVibrateOverrideAudibleMedia() {
        assertFalse(eligible(mode = AudioManager.RINGER_MODE_SILENT))
        assertFalse(eligible(mode = AudioManager.RINGER_MODE_VIBRATE))
    }

    @Test fun doNotDisturbSilencesEvenMediaAndPriorityExceptions() {
        assertFalse(eligible(filter = NotificationManager.INTERRUPTION_FILTER_NONE))
        assertFalse(eligible(filter = NotificationManager.INTERRUPTION_FILTER_PRIORITY))
        assertFalse(eligible(filter = NotificationManager.INTERRUPTION_FILTER_ALARMS))
    }

    @Test fun mutedOrUnavailableMediaVolumeStaysQuiet() {
        assertFalse(eligible(volume = 0))
        assertFalse(eligible(volume = -1))
    }
}

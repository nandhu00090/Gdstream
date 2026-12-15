package com.gdstream

import android.app.NotificationManager
import android.media.AudioManager

// Only the launch cue follows the ringer. Android normally treats it as media.
internal fun shouldPlayIntroSound(ringerMode: Int, mediaVolume: Int, interruptionFilter: Int): Boolean =
    ringerMode == AudioManager.RINGER_MODE_NORMAL && mediaVolume > 0 &&
        (interruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL ||
            interruptionFilter == NotificationManager.INTERRUPTION_FILTER_UNKNOWN)

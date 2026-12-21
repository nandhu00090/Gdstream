package com.gdstream

import kotlin.math.roundToInt

/** A continuous gesture spans the hardware range followed by the PCM boost range. */
internal data class PlaybackVolume(val level: Double, val steps: Int) {
    val step = (level.coerceAtMost(1.0) * steps).roundToInt()
    val pcmLevel = level.coerceAtLeast(1.0)

    companion object {
        fun capture(step: Int, steps: Int, previous: PlaybackVolume?): PlaybackVolume {
            // Preserve sub-step precision between touches, but respect volume
            // keys and routes whose hardware scale has changed.
            if (previous?.steps == steps && previous.step == step) return previous
            return PlaybackVolume(step.toDouble() / steps, steps)
        }
    }
}

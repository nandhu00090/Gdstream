package com.gdstream

import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.common.LifecycleState

class OnyxHapticsModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "OnyxHaptics"

    @ReactMethod fun tick() = vibrate(VibrationEffect.EFFECT_TICK)
    @ReactMethod fun impact() = vibrate(VibrationEffect.EFFECT_CLICK)
    @ReactMethod fun confirm() = vibrate(VibrationEffect.EFFECT_DOUBLE_CLICK)

    private val motor: Vibrator? by lazy {
        if (Build.VERSION.SDK_INT >= 31) context.getSystemService(VibratorManager::class.java)?.defaultVibrator
        else context.getSystemService(Vibrator::class.java)
    }

    // Legacy vibrator APIs use these attributes to classify a touch pulse.
    private val touchUsage by lazy {
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    }

    @Suppress("DEPRECATION")
    private fun vibrate(id: Int) {
        try {
            if (context.lifecycleState != LifecycleState.RESUMED) return
            if (Settings.System.getInt(context.contentResolver, Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) == 0) return
            val vibrator = motor ?: return
            if (!vibrator.hasVibrator()) return

            val doubleClick = id == VibrationEffect.EFFECT_DOUBLE_CLICK
            val duration = if (id == VibrationEffect.EFFECT_TICK) 8L else 14L
            if (Build.VERSION.SDK_INT < 26) {
                if (doubleClick) vibrator.vibrate(DOUBLE_PATTERN, -1, touchUsage)
                else vibrator.vibrate(duration, touchUsage)
                return
            }
            val effect = when {
                Build.VERSION.SDK_INT >= 29 -> VibrationEffect.createPredefined(id)
                doubleClick -> VibrationEffect.createWaveform(DOUBLE_PATTERN, intArrayOf(0, 55, 0, 75), -1)
                else -> VibrationEffect.createOneShot(duration, if (id == VibrationEffect.EFFECT_TICK) 42 else 80)
            }
            if (Build.VERSION.SDK_INT >= 33) {
                vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
            } else vibrator.vibrate(effect, touchUsage)
        } catch (_: RuntimeException) {
            // A missing service or unavailable driver must not interrupt the UI action.
        }
    }

    private companion object {
        val DOUBLE_PATTERN = longArrayOf(0, 8, 55, 10)
    }
}

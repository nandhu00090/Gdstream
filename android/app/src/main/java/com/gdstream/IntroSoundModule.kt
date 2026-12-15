package com.gdstream

import android.app.NotificationManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import android.os.Process
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.common.LifecycleState

class IntroSoundModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context), LifecycleEventListener {

    // Confine the player and its asynchronous callbacks to the same looper.
    private var active: MediaPlayer? = null

    override fun getName() = "IntroSoundModule"

    override fun initialize() {
        super.initialize()
        context.addLifecycleEventListener(this)
    }

    private fun release(player: MediaPlayer? = active) {
        if (player == null || player !== active) return
        active = null
        try {
            // release also stops playback, including a player still preparing.
            player.release()
        } catch (_: Exception) { }
    }

    private fun deviceAllowsIntro(): Boolean {
        return try {
            val audio = context.getSystemService(AudioManager::class.java) ?: return false
            // The interruption filter is available from API 23 (Onyx requires API 24).
            val notifications = context.getSystemService(NotificationManager::class.java) ?: return false
            shouldPlayIntroSound(
                audio.ringerMode,
                audio.getStreamVolume(AudioManager.STREAM_MUSIC),
                notifications.currentInterruptionFilter
            )
        } catch (_: RuntimeException) {
            // Keep the optional cue silent if the device cannot report its sound policy.
            false
        }
    }

    @ReactMethod
    fun playIntroSound() {
        // Read system services on the async native module queue, off the splash UI thread.
        if (!deviceAllowsIntro()) return
        UiThreadUtil.runOnUiThread {
            release()
            if (context.lifecycleState != LifecycleState.RESUMED) return@runOnUiThread
            try {
                val player = MediaPlayer()
                active = player
                player.setAudioAttributes(AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build())
                val descriptor = context.resources.openRawResourceFd(R.raw.onyx_intro)
                    ?: error("Could not open Onyx intro")
                descriptor.use { asset ->
                    player.setDataSource(asset.fileDescriptor, asset.startOffset, asset.length)
                }
                player.setOnCompletionListener { release(it) }
                player.setOnErrorListener { failed, _, _ -> release(failed); true }
                player.setOnPreparedListener { ready ->
                    if (ready === active) {
                        try { ready.start() } catch (_: Exception) { release(ready) }
                    }
                }
                player.prepareAsync()
            } catch (_: Exception) {
                release()
            }
        }
    }

    @ReactMethod
    fun stopIntroSound() {
        UiThreadUtil.runOnUiThread { release() }
    }

    @ReactMethod
    fun exitAppCompletely() {
        UiThreadUtil.runOnUiThread {
            release()
            // A sticky foreground service would otherwise restart the process on exit.
            DownloadForegroundService.stopService(context)
            val activity = context.currentActivity
            try {
                activity?.finishAndRemoveTask()
            } catch (_: RuntimeException) {
                runCatching { activity?.finishAffinity() }
            } finally {
                Handler(Looper.getMainLooper()).post { Process.killProcess(Process.myPid()) }
            }
        }
    }

    override fun onHostPause() = stopIntroSound()
    override fun onHostDestroy() = stopIntroSound()
    override fun onHostResume() = Unit

    override fun invalidate() {
        context.removeLifecycleEventListener(this)
        stopIntroSound()
        super.invalidate()
    }
}

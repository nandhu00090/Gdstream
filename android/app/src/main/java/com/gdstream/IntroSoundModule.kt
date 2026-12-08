package com.gdstream

import android.media.AudioAttributes
import android.media.MediaPlayer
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

    @ReactMethod
    fun playIntroSound() {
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

    override fun onHostPause() = stopIntroSound()
    override fun onHostDestroy() = stopIntroSound()
    override fun onHostResume() = Unit

    override fun invalidate() {
        context.removeLifecycleEventListener(this)
        stopIntroSound()
        super.invalidate()
    }
}

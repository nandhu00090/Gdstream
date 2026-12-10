package com.gdstream

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.common.LifecycleState
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin

class OnyxFoleyModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context), LifecycleEventListener {
    private enum class Cue(val seconds: Double) { POP(0.085), CLICK(0.028), CHIME(0.36) }

    private val thread = HandlerThread("OnyxFoley").apply { start() }
    private val worker = Handler(thread.looper)
    private val voices = LinkedHashSet<AudioTrack>() // Worker thread only.
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    @Volatile private var closed = false

    override fun getName() = "OnyxFoleyModule"

    override fun initialize() {
        super.initialize()
        context.addLifecycleEventListener(this)
    }

    @ReactMethod fun playPop(freqHz: Double) = enqueue(Cue.POP, freqHz)
    @ReactMethod fun playClick(freqHz: Double) = enqueue(Cue.CLICK, freqHz)
    @ReactMethod fun playChime(baseHz: Double) = enqueue(Cue.CHIME, baseHz)

    private fun enqueue(cue: Cue, hz: Double) {
        if (closed || !hz.isFinite() || hz <= 0) return
        val requested = SystemClock.uptimeMillis()
        worker.post {
            if (closed || context.lifecycleState != LifecycleState.RESUMED ||
                SystemClock.uptimeMillis() - requested > 200) return@post
            var track: AudioTrack? = null
            try {
                if (audio.ringerMode != AudioManager.RINGER_MODE_NORMAL) return@post
                val pcm = synthesize(cue, hz.coerceIn(60.0, 6000.0))
                if (voices.size >= 4) release(voices.first())
                val voice = AudioTrack.Builder()
                    .setAudioAttributes(AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                    .setAudioFormat(AudioFormat.Builder().setSampleRate(RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .setBufferSizeInBytes(pcm.size * 2).build()
                track = voice
                voices.add(voice)
                if (voice.write(pcm, 0, pcm.size) != pcm.size) { release(voice); return@post }
                voice.setPlaybackPositionUpdateListener(object : AudioTrack.OnPlaybackPositionUpdateListener {
                    override fun onMarkerReached(track: AudioTrack) = release(track)
                    override fun onPeriodicNotification(track: AudioTrack) = Unit
                }, worker)
                voice.setNotificationMarkerPosition(pcm.size)
                voice.play()
                // Some outputs omit the final marker. Bound the lifetime on those routes too.
                worker.postDelayed({ release(voice) }, 1500L)
            } catch (_: Exception) { track?.let(::release) }
        }
    }

    private fun release(track: AudioTrack) {
        if (voices.remove(track)) runCatching { track.release() }
    }

    private fun synthesize(cue: Cue, hz: Double): ShortArray {
        val pcm = ShortArray((cue.seconds * RATE).toInt())
        val ratios = doubleArrayOf(1.0, 1.25, 1.5)
        val sweep = if (cue == Cue.POP) 0.42 else -0.45
        for (i in pcm.indices) {
            val t = i.toDouble() / RATE
            val tail = min(1.0, (pcm.lastIndex - i) / (0.004 * RATE))
            val sample = if (cue == Cue.CHIME) {
                var chord = 0.0
                for (n in ratios.indices) {
                    val age = t - n * 0.052
                    if (age >= 0) chord += sin(2 * PI * hz * ratios[n] * age) *
                        min(1.0, age / 0.004) * exp(-age * 15) * 0.085
                }
                chord
            } else {
                // Integrate the linear frequency ramp to keep phase continuous.
                sin(2 * PI * hz * (t + sweep * t * t / (2 * cue.seconds))) *
                    min(1.0, t / 0.002) * exp(-4 * t / cue.seconds) * 0.16
            }
            pcm[i] = (Short.MAX_VALUE * sample * tail).toInt().toShort()
        }
        return pcm
    }

    override fun onHostResume() = Unit
    override fun onHostPause() {
        if (closed) return
        worker.removeCallbacksAndMessages(null)
        worker.post { voices.toList().forEach(::release) }
    }
    override fun onHostDestroy() = onHostPause()

    override fun invalidate() {
        closed = true
        context.removeLifecycleEventListener(this)
        worker.removeCallbacksAndMessages(null)
        worker.post {
            voices.toList().forEach(::release)
            thread.quitSafely()
        }
        super.invalidate()
    }

    companion object { private const val RATE = 44100 }
}

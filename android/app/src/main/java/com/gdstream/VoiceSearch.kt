package com.gdstream

import android.Manifest
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.common.LifecycleState
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONArray
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.sqrt

private const val RATE = 16000
private const val LIMIT_SECONDS = 12

internal class VoiceWindow {
    var samples = 0
        private set
    var heard = false
        private set

    // Silero reports the end of the most recent voiced frame, in samples.
    fun advance(count: Int, lastVoice: Long): Boolean {
        samples += count
        if (lastVoice > 0) heard = true
        return samples >= LIMIT_SECONDS * RATE || (heard && samples - lastVoice >= RATE)
    }
}

internal fun voiceContext(titles: String): CaptionContext {
    val seen = HashSet<String>()
    val kept = StringBuilder()
    var remaining = 4096
    for (line in titles.lineSequence()) {
        val title = line.trim()
        if (title.isEmpty() || '\u0000' in title || !seen.add(title.lowercase())) continue
        val size = title.toByteArray().size + if (kept.isEmpty()) 0 else 1
        if (size > remaining) continue
        if (kept.isNotEmpty()) kept.append('\n')
        kept.append(title)
        remaining -= size
    }
    return CaptionContext(titles = kept.toString())
}

internal fun StringBuilder.appendVoice(bytes: ByteArray?) {
    if (bytes == null) return
    val events = JSONArray(String(bytes, Charsets.UTF_8))
    for (i in 0 until events.length()) {
        val event = events.getJSONObject(i)
        if (event.getString("type") != "commit") continue
        val words = event.getJSONArray("words")
        for (j in 0 until words.length()) {
            val word = words.getJSONObject(j)
            if (isNotEmpty() && !word.optBoolean("join")) append(' ')
            append(word.getString("text"))
        }
    }
}

internal class VoiceSearch(
    private val context: ReactApplicationContext,
    private val io: Executor,
    private val engine: CaptionEngine,
    private val models: () -> CaptionModels,
    private val unavailable: () -> Boolean,
) : LifecycleEventListener {
    private class Request(val id: String) {
        @Volatile var stopping = false
        @Volatile var discarded = false
    }
    private val active = AtomicReference<Request?>()

    init { context.addLifecycleEventListener(this) }

    override fun onHostPause() = cancel()
    override fun onHostDestroy() = cancel()
    override fun onHostResume() {}

    fun close() {
        cancel()
        context.removeLifecycleEventListener(this)
    }

    fun cancel() { active.get()?.discarded = true }

    fun stop(id: String, discard: Boolean) {
        val request = active.get()?.takeIf { it.id == id } ?: return
        if (discard) request.discarded = true else request.stopping = true
    }

    fun ready(promise: Promise) {
        try {
            check(!unavailable())
            io.execute {
                try {
                    // No catalog refresh or manifest network lookup on mic taps.
                    check(TinyAsr.version() > 0)
                    val store = models()
                    store.loadInstalled(CaptionDownload())
                    promise.resolve(store.ready("en"))
                } catch (failure: Throwable) {
                    promise.reject("VOICE_UNAVAILABLE", "Offline voice search unavailable", failure)
                }
            }
        } catch (failure: Throwable) {
            promise.reject("VOICE_UNAVAILABLE", "Offline voice search unavailable", failure)
        }
    }

    fun start(id: String, titles: String, promise: Promise) {
        val request = Request(id)
        try {
            check(!unavailable() && context.lifecycleState == LifecycleState.RESUMED)
            check(active.compareAndSet(null, request))
            io.execute {
                try {
                    val result = if (request.discarded) "" else {
                        val files = models().selection("en")
                        engine.withVoice(files, voiceContext(titles)) { capture(request, it) }
                    }
                    when {
                        request.discarded -> promise.reject("VOICE_CANCEL", "Cancelled")
                        result.isBlank() -> promise.reject("VOICE_EMPTY", "No speech detected")
                        else -> promise.resolve(result)
                    }
                } catch (failure: Throwable) {
                    val code = when (failure) {
                        is SecurityException -> "VOICE_PERMISSION"
                        is LinkageError -> "VOICE_UNAVAILABLE"
                        else -> "VOICE_MIC"
                    }
                    promise.reject(code, "Could not record or recognize speech", failure)
                } finally {
                    active.compareAndSet(request, null)
                }
            }
        } catch (failure: Throwable) {
            active.compareAndSet(request, null)
            promise.reject("VOICE_UNAVAILABLE", "Offline voice search unavailable", failure)
        }
    }

    private fun level(request: Request, rms: Double, speech: Boolean) {
        if (request.discarded || !context.hasActiveReactInstance()) return
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("VOICE_SEARCH_LEVEL", Arguments.createMap().apply {
                putString("id", request.id)
                putDouble("level", (rms * 8).coerceIn(0.0, 1.0))
                putBoolean("speech", speech)
            })
    }

    private fun capture(request: Request, session: Long): String {
        if (request.discarded || request.stopping) return ""
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
            throw SecurityException()
        val channel = AudioFormat.CHANNEL_IN_MONO
        val encoding = AudioFormat.ENCODING_PCM_16BIT
        val min = AudioRecord.getMinBufferSize(RATE, channel, encoding)
        check(min > 0)
        val window = VoiceWindow()
        val transcript = StringBuilder()
        val recorder = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, channel, encoding,
            maxOf(min, RATE * 2))
        try {
            check(recorder.state == AudioRecord.STATE_INITIALIZED)
            if (request.discarded) return ""
            recorder.startRecording()
            check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            val raw = ShortArray(640)
            val pcm = FloatArray(raw.size)
            val start = SystemClock.elapsedRealtime()
            var lastRead = start
            var nextLevel = start
            level(request, 0.0, false)
            while (!request.discarded && !request.stopping) {
                val now = SystemClock.elapsedRealtime()
                if (now - start >= LIMIT_SECONDS * 1000L) break
                val n = recorder.read(raw, 0, raw.size, AudioRecord.READ_NON_BLOCKING)
                check(n >= 0)
                if (n == 0) {
                    check(now - lastRead < 2000)
                    Thread.sleep(10)
                    continue
                }
                lastRead = now
                var power = 0.0
                for (i in 0 until n) {
                    pcm[i] = raw[i] / 32768f
                    power += pcm[i] * pcm[i]
                }
                transcript.appendVoice(TinyAsr.push(session, pcm, n))
                val voiced = TinyAsr.lastVoice(session)
                if (window.advance(n, voiced)) break
                if (now >= nextLevel) {
                    level(request, sqrt(power / n), voiced > 0 && window.samples - voiced < RATE / 5)
                    nextLevel = now + 80
                }
            }
        } finally {
            runCatching { recorder.stop() }
            recorder.release()
        }
        if (request.discarded) return ""
        transcript.appendVoice(TinyAsr.finish(session))
        return transcript.toString().trim()
    }
}

package com.gdstream

import java.nio.ByteBuffer
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.LockSupport
import kotlin.math.abs

/** One owner per playing interval. Codec and native model lifetimes are serialized
 * on the inference executor. Close invalidates queued UI events immediately. */
internal class CaptionWorker(
    val owner: Any,
    val external: Boolean,
    val selection: CaptionSelection,
    val hints: CaptionContext,
    private val language: String,
    private val emit: (List<CaptionCue>, Boolean) -> Unit
) {
    val packets = ArrayBlockingQueue<CaptionPacket>(96)
    @Volatile var closed = false
    @Volatile var unavailable = false
    @Volatile var inputEnded = false
    @Volatile var fallback = false
        private set
    @Volatile var decodedMs: Long? = null
        private set
    @Volatile var mix = "pending"
        private set
    @Volatile var gaps = 0
        private set
    val pcm by lazy { CaptionPcm() }

    fun run() {
        if (closed) return
        val models = TinyAsr.load(selection.model.path, selection.vad.path)
        if (models == 0L) {
            // The C loader reports a single failure for both files.
            if (!closed) {
                selection.model.delete()
                selection.vad.delete()
            }
            error("Invalid pack")
        }
        val speech = CaptionSpeech(models, language, hints, { closed }, { throughMs, mode, gap ->
            decodedMs = throughMs
            mix = mode
            if (gap) gaps++
        }) { cues ->
            if (!closed) emit(cues, fallback)
        }
        try {
            try {
                CaptionDecoder({ closed || unavailable }, speech::accept).use { decoder ->
                    while (!closed && !unavailable) {
                        val packet = packets.poll(12, TimeUnit.MILLISECONDS)
                        if (packet != null) decoder.send(packet)
                        else if (inputEnded && packets.isEmpty()) {
                            decoder.finish()
                            speech.finish()
                            return
                        } else decoder.drain()
                    }
                }
            } catch (failure: Exception) {
                // E.g. FFmpeg playback is available but the device has no DTS decoder.
                DebugLogger.logDeferred("CAPTION_PCM_FALLBACK", "decode=${failure.javaClass.simpleName}")
                unavailable = true
            }
            if (closed) return
            packets.clear()
            speech.reset()
            var epoch = pcm.epoch.get()
            decodedMs = null
            fallback = true
            while (!closed) {
                if (epoch != pcm.epoch.get()) {
                    speech.reset()
                    epoch = pcm.epoch.get()
                    emit(emptyList(), true)
                }
                if (!pcm.consume { slot ->
                    if (slot.epoch == epoch) speech.accept(slot.bytes, null, slot.rate, slot.channels, slot.floating)
                }) LockSupport.parkNanos(10_000_000)
            }
        } finally {
            speech.reset()
            TinyAsr.free(models)
        }
    }
}

internal class CaptionSpeech(
    private val models: Long,
    private val language: String,
    private val hints: CaptionContext,
    private val closed: () -> Boolean,
    private val progress: (Long?, String, Boolean) -> Unit,
    private val emit: (List<CaptionCue>) -> Unit
) {
    private var session = 0L
    private var originUs = 0L
    private var frames = 0L
    private var rate = 0
    private lateinit var converter: CaptionResampler

    private fun report(events: ByteArray?) {
        if (events == null || closed()) return
        val cues = finalCues(events.toString(Charsets.UTF_8), originUs)
        if (cues.isNotEmpty()) emit(cues)
    }

    fun accept(bytes: ByteBuffer, ptsUs: Long?, sampleRate: Int, channels: Int, floating: Boolean, mask: Int = 0) {
        // Ignore packet timestamp rounding. A real gap or splice needs a new time
        // origin, otherwise every subsequent sentence drifts by the missing audio.
        val gap = session != 0L && (rate != sampleRate ||
            ptsUs != null && abs(ptsUs - originUs - frames * 1_000_000L / rate) > 100_000L)
        if (gap) finish()
        if (closed()) return
        if (session == 0L) {
            session = TinyAsr.start(models, language, hints.roles, hints.cast, hints.names)
            check(session != 0L)
            rate = sampleRate
            originUs = ptsUs ?: 0L
            frames = 0
            converter = CaptionResampler { samples, n ->
                if (!closed()) report(TinyAsr.push(session, samples, n))
            }
        }
        frames += bytes.remaining() / (channels * if (floating) 4 else 2)
        converter.accept(bytes, rate, channels, floating, mask)
        progress(if (ptsUs == null) null else (originUs + frames * 1_000_000L / rate) / 1000L, converter.mode, gap)
    }

    fun finish() {
        if (session != 0L && !closed()) {
            converter.drain()
            report(TinyAsr.finish(session))
        }
        reset()
    }

    fun reset() {
        TinyAsr.stop(session)
        session = 0L
    }
}

package com.gdstream

import java.io.File
import java.util.concurrent.locks.LockSupport

/** One owner per playing interval. All native calls, including destruction,
 * are serialized on the inference executor, never on either player looper. */
internal class CaptionWorker(
    val owner: Any,
    val external: Boolean,
    private val files: List<File>,
    private val language: String,
    private val emit: (Int, String) -> Unit
) {
    val pcm = CaptionPcm()
    @Volatile var closed = false
    @Volatile var ending = false

    fun run() {
        if (closed) return
        val models = TinyAsr.load(files[0].path, files[1].path)
        if (models == 0L) {
            if (!closed) files.forEach { it.delete() }
            error("Invalid pack")
        }
        var session = 0L
        var generation = -1
        var rate = 0
        fun report(events: ByteArray?) {
            if (events != null && !closed && generation == pcm.epoch.get())
                emit(generation, events.toString(Charsets.UTF_8))
        }
        fun converter() = CaptionResampler { samples, n ->
            if (!closed && generation == pcm.epoch.get()) report(TinyAsr.push(session, samples, n))
        }
        var resampler = converter()
        try {
            while (!closed) {
                if (generation != pcm.epoch.get()) {
                    TinyAsr.stop(session)
                    session = 0L
                    generation = pcm.epoch.get()
                    emit(generation, "[]")
                }
                val consumed = pcm.consume { slot ->
                    if (slot.epoch != generation) return@consume
                    if (session == 0L || rate != slot.rate) {
                        TinyAsr.stop(session)
                        session = TinyAsr.start(models, language)
                        check(session != 0L)
                        rate = slot.rate
                        resampler = converter()
                    }
                    resampler.accept(slot)
                }
                if (!consumed) {
                    if (ending) {
                        if (session != 0L) {
                            resampler.drain()
                            report(TinyAsr.finish(session))
                        }
                        break
                    }
                    LockSupport.parkNanos(10_000_000)
                }
            }
        } finally {
            TinyAsr.stop(session)
            TinyAsr.free(models)
        }
    }
}

package com.gdstream

import java.util.concurrent.Executor

/** A single bounded queue of upcoming cues. Taking a cue atomically freezes its visible choice.
 * A worker can publish a decoded frame before OCR finishes, but can never write to the view. */
internal class DiscCueLookahead<K : Any, F : Any>(
    private val limit: Int,
    private val worker: Executor,
    private val onPlayerThread: (() -> Unit) -> Unit,
    private val clockUs: () -> Long,
    private val recognize: (F) -> String?,
    private val keepDecodedFrame: Boolean = true,
    private val releaseScratch: (F) -> Unit = {},
    private val completed: (K, Long, String) -> Unit
) {
    data class Choice<F>(val frame: F?, val text: String?)
    private class Entry<F>(val startUs: Long, var load: (() -> F?)?, var frame: F? = null, var text: String? = null) {
        var recognizing = false
        var transferred = false
    }
    private val entries = LinkedHashMap<K, Entry<F>>()
    private var draining = false

    @Synchronized fun offer(key: K, startUs: Long, load: () -> F?) {
        if (key in entries) return
        val pending = entries.entries.firstOrNull { it.value.load != null }
        if (pending != null) {
            if (pending.value.startUs <= startUs) return
            entries.remove(pending.key)
        }
        if (entries.size == limit) discard(entries.keys.first())
        entries[key] = Entry(startUs, load)
        if (!draining) {
            draining = true
            worker.execute(::drain)
        }
    }

    private fun drain() {
        while (true) {
            val (key, entry, load) = synchronized(this) {
                val next = entries.entries.firstOrNull { it.value.load != null }
                if (next == null) { draining = false; return }
                val entry = next.value
                Triple(next.key, entry, checkNotNull(entry.load).also { entry.load = null })
            }
            val frame = try { load() } catch (error: RuntimeException) {
                DebugLogger.log("DISC_SUBTITLE_OCR", isoFailureDetails(error))
                null
            } ?: continue
            synchronized(this) {
                entry.recognizing = true
                if (keepDecodedFrame && entries[key] === entry) entry.frame = frame
            }
            val text = try {
                if (!current(key, entry)) continue
                recognize(frame)
            } finally {
                synchronized(this) {
                    entry.recognizing = false
                    if (!keepDecodedFrame || entries[key] !== entry && !entry.transferred) releaseScratch(frame)
                }
            }
            onPlayerThread {
                val status = synchronized(this) {
                    when {
                        entries[key] !== entry -> "discarded"
                        text == null -> "unavailable"
                        clockUs() >= entry.startUs -> "late"
                        else -> { entry.text = text; "ready" }
                    }
                }
                completed(key, entry.startUs, status)
            }
        }
    }

    @Synchronized private fun current(key: K, entry: Entry<F>) = entries[key] === entry
    @Synchronized fun take(key: K): Choice<F> {
        val entry = entries.remove(key)
        if (entry?.frame != null) entry.transferred = true
        return Choice(entry?.frame, entry?.text)
    }
    @Synchronized fun isQueued(key: K) = entries[key]?.load != null
    @Synchronized fun discardQueued(key: K) { if (isQueued(key)) entries.remove(key) }
    private fun discard(key: K) {
        val entry = entries.remove(key) ?: return
        if (!entry.recognizing) entry.frame?.let(releaseScratch)
    }
    @Synchronized fun clear() { entries.keys.toList().forEach(::discard) }
}

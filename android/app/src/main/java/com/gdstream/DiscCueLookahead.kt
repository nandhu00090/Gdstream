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
    private val completed: (K, Long, String) -> Unit
) {
    data class Choice<F>(val frame: F?, val text: String?)
    private class Entry<F>(val startUs: Long, var load: (() -> F?)?, var frame: F? = null, var text: String? = null)
    private val entries = LinkedHashMap<K, Entry<F>>()
    private var draining = false

    @Synchronized fun offer(key: K, startUs: Long, load: () -> F?) {
        if (key in entries) return
        if (entries.size == limit) entries.remove(entries.keys.first())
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
            val frame = load() ?: continue
            synchronized(this) {
                if (keepDecodedFrame && entries[key] === entry) entry.frame = frame
            }
            if (!current(key, entry)) continue
            val text = recognize(frame)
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
        return Choice(entry?.frame, entry?.text)
    }
    @Synchronized fun isQueued(key: K) = entries[key]?.load != null
    @Synchronized fun discardQueued(key: K) { if (isQueued(key)) entries.remove(key) }
    @Synchronized fun clear() = entries.clear()
}

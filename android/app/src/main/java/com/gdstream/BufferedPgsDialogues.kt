package com.gdstream

/** The extractor can fill Media3's buffer before the user selects a track. Retain a small
 * amount of compressed English dialogue for later selection. Only the selected PID runs OCR. */
internal class BufferedPgsDialogues(private val preparation: DiscCueLookahead<Key, DiscDialogue>) {
    data class Key(val track: String, val timeUs: Long, val token: Int)
    private class Sample(val size: Int, val decode: () -> DiscDialogue?)
    private val buffered = LinkedHashMap<Key, Sample>()
    private var bytes = 0L
    private var selected: String? = null
    private var fromUs = 0L
    private var closed = false
    private var beforeFirstSelection = true

    @Synchronized fun accepts(track: String, size: Int) =
        !closed && (track == selected || beforeFirstSelection) && size <= MAX_BYTES

    @Synchronized fun buffer(track: String, timeUs: Long, size: Int, decode: () -> DiscDialogue?): Int {
        if (!accepts(track, size)) return 0
        val key = Key(track, timeUs, tokens.incrementAndGet())
        buffered[key] = Sample(size, decode)
        bytes += size
        while (buffered.size > 16 || bytes > MAX_BYTES) {
            // Keep imminent selected samples ahead of distant work on a burst of extraction.
            // A started job owns its input and its small text result can outlive this sample.
            val victim = buffered.keys.firstOrNull { it.track != selected } ?:
                buffered.keys.firstOrNull { it != key && !preparation.isQueued(it) } ?:
                buffered.keys.maxBy { it.timeUs }
            remove(victim)
        }
        if (key in buffered && track == selected && timeUs > fromUs) offer(key)
        return key.token
    }

    private fun offer(key: Key) {
        preparation.offer(key, key.timeUs) {
            val sample = synchronized(this) { buffered.remove(key)?.also { bytes -= it.size } }
            sample?.decode?.invoke()
        }
    }

    @Synchronized fun select(track: String?, positionUs: Long) {
        preparation.clear()
        selected = track
        if (track != null) beforeFirstSelection = false
        fromUs = positionUs
        for (key in buffered.keys) {
            if (key.track == track && key.timeUs > positionUs) offer(key)
        }
    }

    @Synchronized fun take(key: Key): String? {
        fromUs = key.timeUs
        val text = preparation.take(key).text
        buffered.keys.filter { it == key || it.timeUs < key.timeUs }.forEach(::remove)
        buffered.keys.filter { it.track == selected && it.timeUs > fromUs }.minByOrNull { it.timeUs }?.let(::offer)
        return text
    }

    private fun remove(key: Key) {
        buffered.remove(key)?.let { bytes -= it.size }
        preparation.discardQueued(key)
    }

    @Synchronized fun clear() {
        buffered.clear()
        bytes = 0
        selected = null
        preparation.clear()
    }

    @Synchronized fun close() { closed = true; clear() }

    private companion object {
        const val MAX_BYTES = 4 * 1024 * 1024
        val tokens = java.util.concurrent.atomic.AtomicInteger()
    }
}

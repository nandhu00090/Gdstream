package com.gdstream

/** The extractor can fill Media3's buffer before the user selects a track. Retain a small
 * number of its already-cropped English dialogue bitmaps. Only the selected PID runs OCR. */
internal class BufferedPgsDialogues(private val preparation: DiscCueLookahead<Key, DiscDialogue>) {
    data class Key(val track: String, val timeUs: Long, val token: Int)
    private val buffered = LinkedHashMap<Key, DiscDialogue>()
    private var bytes = 0L
    private var selected: String? = null
    private var fromUs = 0L
    private var closed = false

    @Synchronized fun buffer(track: String, timeUs: Long, dialogue: DiscDialogue): Int {
        val size = dialogue.bitmap.byteCount
        if (closed || size > MAX_BYTES) return 0
        val key = Key(track, timeUs, tokens.incrementAndGet())
        buffered[key] = dialogue
        bytes += size
        while (buffered.size > 16 || bytes > MAX_BYTES) {
            // Keep imminent selected samples ahead of distant work on a burst of extraction.
            // A started job owns its input and its small text result can outlive this bitmap.
            val victim = buffered.keys.firstOrNull { it.track != selected } ?:
                buffered.keys.firstOrNull { it != key && !preparation.isQueued(it) } ?:
                buffered.keys.maxBy { it.timeUs }
            remove(victim)
        }
        if (key in buffered && track == selected && timeUs > fromUs) preparation.offer(key, timeUs) { dialogue }
        return key.token
    }

    @Synchronized fun select(track: String?, positionUs: Long) {
        preparation.clear()
        selected = track
        fromUs = positionUs
        for ((key, dialogue) in buffered) {
            if (key.track == track && key.timeUs > positionUs) preparation.offer(key, key.timeUs) { dialogue }
        }
    }

    @Synchronized fun take(key: Key): String? {
        fromUs = key.timeUs
        val text = preparation.take(key).text
        buffered.keys.filter { it == key || it.timeUs < key.timeUs }.forEach(::remove)
        return text
    }

    private fun remove(key: Key) {
        buffered.remove(key)?.let { bytes -= it.bitmap.byteCount }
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

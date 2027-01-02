package com.gdstream

import org.json.JSONArray
import java.util.TreeMap
import kotlin.math.roundToLong

internal data class CaptionCue(val startMs: Long, val endMs: Long, val text: String)

private val sentenceEnd = Regex("""[.!?。！？؟।॥…]["'»”’）)\]]*$""")
private val abbreviation = Regex("""(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|[A-Z])\.""")
private val punctuation = Regex("""[.,;:!?。！？、，؟।॥…]+""")

/** TinyASR word times are seconds relative to the beginning of this PCM session. */
internal fun finalCues(json: String, originUs: Long, columns: Int = 42): List<CaptionCue> {
    if (!json.contains("\"commit\"")) return emptyList()
    val result = mutableListOf<CaptionCue>()
    val events = JSONArray(json)
    for (i in 0 until events.length()) {
        val event = events.getJSONObject(i)
        if (event.getString("type") != "commit") continue
        val words = event.getJSONArray("words")
        val pages = mutableListOf<String>()
        var start = 0L
        var end = 0L
        var first = ""
        var line = ""
        fun sentence() {
            if (line.isEmpty()) return
            pages.add(first + line)
            // Use the actual speech interval, sharing it in proportion to page length.
            val total = pages.sumOf { it.length }
            var from = start
            var used = 0
            for (page in pages) {
                used += page.length
                val to = start + (end - start) * used / total
                if (to > from) result.add(CaptionCue(from, to, page))
                from = to
            }
            pages.clear()
            first = ""
            line = ""
        }
        for (j in 0 until words.length()) {
            val word = words.getJSONObject(j)
            val text = word.getString("text").trim()
            if (text.isEmpty()) continue
            val at = (originUs / 1000.0 + word.getDouble("start") * 1000).roundToLong()
            if (at - end >= 1200) sentence()
            if (line.isEmpty()) start = at
            end = (originUs / 1000.0 + word.getDouble("end") * 1000).roundToLong()
            val join = word.optBoolean("join", false)
            val added = if (join || line.isEmpty()) text else " $text"
            val candidate = line + added
            if (line.isNotEmpty() && candidate.codePointCount(0, candidate.length) > columns &&
                !(join && punctuation.matches(text))) {
                if (first.isEmpty()) first = line + "\n"
                else {
                    pages.add(first + line)
                    first = ""
                }
                line = text
            } else line = candidate
            if (sentenceEnd.containsMatchIn(text) && !abbreviation.matches(text)) sentence()
        }
        sentence()
    }
    return result
}

/** The packet reader bounds look-ahead to 30 seconds. Keep every final in that
 * interval, even when commits arrive in separate batches or out of PTS order. */
internal class CaptionTimeline {
    private val pending = TreeMap<Long, CaptionCue>()
    private var displayed: Long? = null
    private var firstLive: Long? = null
    var finalized = 0
        private set
    var late = 0
        private set
    var dropped = 0
        private set

    fun add(cues: List<CaptionCue>, positionMs: Long, live: Boolean = false) {
        for (cue in cues) {
            finalized++
            // A codec fallback may start while already-finalized buffered cues
            // are still pending. Avoid replaying the same dialogue behind them.
            val lastEnd = pending.lastEntry()?.value?.endMs
            if (live && firstLive == null && lastEnd != null && positionMs < lastEnd) {
                dropped++
                continue
            }
            val start = if (live && lastEnd != null) maxOf(positionMs, lastEnd + 50)
                else if (live) positionMs
                else cue.startMs
            val speechEnd = if (live) start + (cue.endMs - cue.startMs).coerceAtMost(4000) else cue.endMs
            if (start < positionMs) late++
            val until = maxOf(start + 1400, speechEnd + 350)
            if (until <= positionMs || pending.containsKey(start)) {
                dropped++
                continue
            }
            // A late but still current word also needs reading time. The next
            // speaker always takes priority over the minimum and the tail.
            val next = pending.higherKey(start)
            val end = minOf(maxOf(until, positionMs + 1400), next?.minus(50) ?: Long.MAX_VALUE)
            if (end <= maxOf(start, positionMs)) {
                dropped++
                continue
            }
            pending.lowerEntry(start)?.value?.let { previous ->
                if (previous.endMs > start - 50) {
                    pending[previous.startMs] = previous.copy(endMs = start - 50)
                }
            }
            if (live && firstLive == null) firstLive = start
            pending[start] = cue.copy(startMs = start, endMs = end)
        }
    }

    fun flushLive() {
        val from = firstLive ?: return
        val live = pending.tailMap(from)
        dropped += live.keys.count { it != displayed }
        live.clear()
        firstLive = null
    }

    fun at(positionMs: Long): CaptionCue? {
        while (true) {
            val cue = pending.firstEntry()?.value ?: return null
            if (cue.endMs <= positionMs) {
                if (displayed != cue.startMs) dropped++
                pending.pollFirstEntry()
                continue
            }
            if (cue.startMs > positionMs) return null
            displayed = cue.startMs
            return cue
        }
    }

    fun nextBoundaryMs(positionMs: Long): Long? =
        pending.firstEntry()?.value?.let { if (positionMs < it.startMs) it.startMs else it.endMs }
}

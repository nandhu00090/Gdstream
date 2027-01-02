package com.gdstream

import org.json.JSONArray
import java.util.ArrayDeque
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

/** Application looper only. A discontinuity always starts a fresh queue. */
internal class CaptionTimeline {
    private val pending = ArrayDeque<CaptionCue>()
    private var through = Long.MIN_VALUE

    fun add(cues: List<CaptionCue>, livePositionMs: Long? = null) {
        for (cue in cues) {
            // Only PCM fallback lacks future PTS. Give each final a fresh reading
            // interval there. Never resurrect expired look-ahead text.
            val start = maxOf(livePositionMs ?: cue.startMs, through)
            val end = if (livePositionMs == null) cue.endMs
                else start + (cue.endMs - cue.startMs).coerceIn(1200, 4000)
            if (end <= start || pending.size >= 256) continue
            pending.addLast(cue.copy(startMs = start, endMs = end))
            through = end
        }
    }

    fun at(positionMs: Long): CaptionCue? {
        while (pending.isNotEmpty() && pending.first.endMs <= positionMs) pending.removeFirst()
        return pending.peekFirst()?.takeIf { positionMs >= it.startMs }
    }

    fun nextBoundaryMs(positionMs: Long): Long? =
        pending.peekFirst()?.let { if (positionMs < it.startMs) it.startMs else it.endMs }
}

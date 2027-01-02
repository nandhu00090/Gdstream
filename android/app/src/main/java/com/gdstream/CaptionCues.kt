package com.gdstream

import org.json.JSONArray
import java.util.TreeMap
import kotlin.math.roundToLong

internal data class CaptionCue(val startMs: Long, val endMs: Long, val text: String)

private val sentenceEnd = Regex("""[.!?。！？؟।॥…]["'»”’）)\]]*$""")
private val abbreviation = Regex("""(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|[A-Z])\.""")
private val punctuation = Regex("""[.,;:!?。！？、，؟।॥…]+""")

private data class CaptionWord(val text: String, val join: Boolean, val start: Long, val end: Long)

private fun String.width() = codePointCount(0, length)

private fun String.capitalizeCue(): String {
    var index = 0
    while (index < length) {
        val code = codePointAt(index)
        val end = index + Character.charCount(code)
        if (Character.isLetter(code)) return replaceRange(index, end, substring(index, end).uppercase())
        index = end
    }
    return this
}

// Keep punctuation attached. Use a clause break for long dialogue when one
// is available, otherwise fill two lines without cutting through a word.
private fun captionPages(words: List<CaptionWord>, columns: Int): List<String> {
    val pages = mutableListOf<String>()
    var from = 0
    while (from < words.size) {
        var firstLine = ""
        var line = ""
        var clause = -1
        var clauseText = ""
        var next = from
        while (next < words.size) {
            val word = words[next]
            val space = line.isNotEmpty() && !word.join
            val candidate = line + (if (space) " " else "") + word.text
            val attached = word.join && punctuation.matches(word.text)
            if (line.isNotEmpty() && !attached) {
                if (firstLine.width() + candidate.width() > 65) break
                if (candidate.width() > columns) {
                    if (firstLine.isNotEmpty()) break
                    firstLine = line + "\n"
                    line = ""
                }
            }
            line = if (line.isEmpty()) word.text else candidate
            next++
            if (line.endsWith(',') || line.endsWith(';') || line.endsWith('，')) {
                val length = firstLine.width() + line.width()
                if (length in 24..42) {
                    clause = next
                    clauseText = firstLine + line
                }
            }
        }
        val page = firstLine + line
        if (page.width() >= 60 && clause > from && next - clause >= 3) {
            // Include a short parenthetical such as "not yet," with its clause.
            next = clause
            pages.add(clauseText.capitalizeCue())
        } else pages.add(page.capitalizeCue())
        from = next
    }
    return pages
}

/** TinyASR word times are seconds relative to the beginning of this PCM session. */
internal fun finalCues(json: String, originUs: Long, columns: Int = 42): List<CaptionCue> {
    if (!json.contains("\"commit\"")) return emptyList()
    val result = mutableListOf<CaptionCue>()
    fun timedPages(pages: List<String>, start: Long, end: Long) {
        val total = pages.sumOf { it.width() }
        var used = 0
        var from = start
        for (page in pages) {
            used += page.width()
            val to = start + (end - start) * used / total
            if (to > from) result.add(CaptionCue(from, to, page))
            from = to
        }
    }

    fun emit(words: List<CaptionWord>) {
        if (words.isEmpty()) return
        // Preserve the spoken start of short replies. For a long continuous
        // utterance, apportion the full interval across all its sentence pages.
        val long = words.sumOf { it.text.width() + if (it.join) 0 else 1 } > 65
        val pages = mutableListOf<String>()
        var first = 0
        words.forEachIndexed { index, word ->
            if (index == words.lastIndex || sentenceEnd.containsMatchIn(word.text) && !abbreviation.matches(word.text)) {
                val sentence = captionPages(words.subList(first, index + 1), columns)
                if (long) pages.addAll(sentence) else timedPages(sentence, words[first].start, word.end)
                first = index + 1
            }
        }
        if (long) timedPages(pages, words.first().start, words.last().end)
    }

    val events = JSONArray(json)
    for (i in 0 until events.length()) {
        val event = events.getJSONObject(i)
        if (event.getString("type") != "commit") continue
        val words = event.getJSONArray("words")
        val utterance = mutableListOf<CaptionWord>()
        for (j in 0 until words.length()) {
            val word = words.getJSONObject(j)
            val text = word.getString("text").trim()
            if (text.isEmpty()) continue
            val start = (originUs / 1000.0 + word.getDouble("start") * 1000).roundToLong()
            val end = (originUs / 1000.0 + word.getDouble("end") * 1000).roundToLong()
            if (utterance.isNotEmpty() && start - utterance.last().end >= 1200) {
                emit(utterance)
                utterance.clear()
            }
            utterance.add(CaptionWord(text, word.optBoolean("join", false), start, end))
        }
        emit(utterance)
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
            // PCM time is anchored to playback at the start of each sink epoch.
            // Allow the 7.2s utterance window, but never replay a stale epoch.
            if (live && positionMs - cue.endMs > 8000) {
                late++
                dropped++
                continue
            }
            var start = cue.startMs
            if (live) {
                start = maxOf(positionMs, (lastEnd ?: -50) + 50)
                if (start - positionMs > 3000) {
                    // Keep the line already on screen and catch up to the latest final.
                    val waiting = pending.tailMap(positionMs, false)
                    dropped += waiting.size
                    waiting.clear()
                    start = maxOf(positionMs, (pending.lastEntry()?.value?.endMs ?: -50) + 50)
                }
            }
            val speechEnd = if (live) start + (cue.endMs - cue.startMs).coerceAtMost(2050) else cue.endMs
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

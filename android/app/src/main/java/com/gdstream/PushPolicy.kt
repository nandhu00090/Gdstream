package com.gdstream

import org.json.JSONArray

internal val obsoleteChannels = listOf("gdstream_archive_playback", "gdstream_update_downloads", "gdstream_updates", "gdstream_download_channel")
private val selector = Regex("[0-9a-f]{16}")

// Mirrors the Worker and libraryNotifications.ts across UTF-16 code units.
internal fun pushSelector(value: String): String {
    var a = 0x811c9dc5.toInt()
    var b = 0x9e3779b9.toInt()
    for (c in value) {
        a = (a xor c.code) * 16777619
        b = (b xor c.code) * 0x85ebca6b.toInt()
    }
    return "%08x%08x".format(a, b)
}

internal data class PushTitle(val id: String, val title: String, val year: String, val quality: String, val series: Boolean)
internal data class TitleBatch(val titles: List<PushTitle>, val ids: List<String>, val count: Int)

internal fun pushBatch(data: Map<String, String>, device: String): TitleBatch? = runCatching {
    require(data["type"] == "new_titles" && device.isNotBlank() && data["installation"] == pushSelector(device))
    val ids = data.getValue("ids").split(',')
    require(ids.size in 1..64 && ids.all { selector.matches(it) } && ids.distinct().size == ids.size)
    val count = data.getValue("count").toInt()
    require(count in ids.size..100000)
    val array = JSONArray(data.getValue("titles"))
    require(array.length() in 1..minOf(3, ids.size))
    val titles = List(array.length()) { i ->
        val row = array.getJSONObject(i)
        val title = noticeText(row.getString("title"), "")
        require(title.isNotEmpty() && row.getString("id") == ids[i])
        val year = row.optString("year").takeIf { it.matches(Regex("(19|20)[0-9]{2}")) }.orEmpty()
        PushTitle(ids[i], title, year, noticeText(row.optString("quality"), "").take(30), row.optBoolean("series"))
    }
    TitleBatch(titles, ids, count)
}.getOrNull()

internal class TitleHistory(previous: String) {
    private val seen = previous.split(',').filter { selector.matches(it) }.toMutableSet()
    fun record(ids: List<String>): List<String> = ids.filter { selector.matches(it) && seen.add(it) }
    fun snapshot() = seen.toList().takeLast(20000).joinToString(",")
}

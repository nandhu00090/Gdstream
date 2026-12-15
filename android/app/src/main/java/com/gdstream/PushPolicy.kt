package com.gdstream

import org.json.JSONArray
import okhttp3.HttpUrl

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
internal fun PushTitle.subtitle(count: Int, matchedYear: String? = null) =
    listOf(if (count > 1) title else if (series) "New series" else "New movie",
        year.ifBlank { matchedYear.orEmpty() }, quality).filter { it.isNotEmpty() }.joinToString(" • ")

private fun searchName(value: String) = value.replace(Regex("""[^\p{L}\p{N}]+"""), " ").trim()

internal fun PushTitle.searchUrl(host: String): HttpUrl {
    val url = HttpUrl.Builder().scheme("https").host(host)
        .addPathSegments(if (series) "3/search/tv" else "3/search/movie")
        .addQueryParameter("query", searchName(title))
    if (year.isNotEmpty()) url.addQueryParameter(if (series) "first_air_date_year" else "year", year)
    return url.build()
}

// Permit rounding when TMDB resizes the landscape frame to a thumbnail.
internal fun isPushBackdrop(width: Int, height: Int) =
    height > 0 && width.toDouble() / height in 1.74..1.82

internal data class PushMatch(
    val year: String, val backdrop: String?, val id: Long = 0, val originalLanguage: String = ""
) {
    fun imagesUrl(host: String, series: Boolean): HttpUrl? {
        if (id <= 0) return null
        return HttpUrl.Builder().scheme("https").host(host).addPathSegment("3")
            .addPathSegment(if (series) "tv" else "movie").addPathSegment(id.toString())
            .addPathSegment("images").addQueryParameter("include_image_language", "en,ta,null").build()
    }

    // BigPictureStyle has no separate title overlay. Prefer localized art
    // before vote score and resolution, independently of the Home carousel.
    fun notificationBackdrop(images: JSONArray): String? {
        val preferred = if (originalLanguage == "ta") "ta" else "en"
        data class Frame(val leaf: String, val priority: Int, val score: Double, val width: Int)
        return (0 until images.length()).asSequence().mapNotNull { index ->
            val row = images.optJSONObject(index) ?: return@mapNotNull null
            val width = row.optInt("width")
            if (!isPushBackdrop(width, row.optInt("height"))) return@mapNotNull null
            val leaf = noticeArtwork(row.optString("file_path")) ?: return@mapNotNull null
            val priority = when {
                row.optString("iso_639_1") == preferred -> 2
                row.optString("iso_639_1") in listOf("en", "ta") -> 1
                row.has("iso_639_1") && row.isNull("iso_639_1") -> 0
                else -> return@mapNotNull null
            }
            Frame(leaf, priority, row.optDouble("vote_average", 0.0), width)
        }.maxWithOrNull(compareBy<Frame>({ it.priority }, { it.score }, { it.width }))?.leaf ?: backdrop
    }
}

internal fun PushTitle.match(results: JSONArray): PushMatch? {
    val field = if (series) "name" else "title"
    val wanted = searchName(title).replace(" ", "")
    if (wanted.isEmpty()) return null
    for (i in 0 until results.length()) {
        val row = results.optJSONObject(i) ?: continue
        if (listOf(field, "original_$field").none {
                searchName(row.optString(it)).replace(" ", "").equals(wanted, ignoreCase = true)
            }) continue
        val released = row.optString(if (series) "first_air_date" else "release_date")
            .take(4).takeIf { it.matches(Regex("(19|20)[0-9]{2}")) }.orEmpty()
        if (year.isNotEmpty() && released != year) continue
        // TMDB's search backdrop is landscape. Never substitute portrait poster art.
        return PushMatch(released, noticeArtwork(row.optString("backdrop_path")),
            row.optLong("id", 0L), row.optString("original_language", ""))
    }
    return null
}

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
        val series = when (row.optString("mediaType").lowercase()) {
            "series", "tv" -> true
            "movie" -> false
            else -> row.optBoolean("series") // Older deliveries used only this flag.
        }
        PushTitle(ids[i], title, year, noticeText(row.optString("quality"), "").take(30), series)
    }
    TitleBatch(titles, ids, count)
}.getOrNull()

internal class TitleHistory(previous: String) {
    private val seen = previous.split(',').filter { selector.matches(it) }.toMutableSet()
    fun record(ids: List<String>): List<String> = ids.filter { selector.matches(it) && seen.add(it) }
    fun snapshot() = seen.toList().takeLast(20000).joinToString(",")
}

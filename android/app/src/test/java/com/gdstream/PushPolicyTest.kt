package com.gdstream

import org.junit.Assert.*
import org.junit.Test

class PushPolicyTest {
    private val device = "device-test"
    private val id = "abcde01234567890"
    private val data = mapOf("installation" to "adf84c9a7fa59296", "type" to "new_titles", "ids" to id, "count" to "1",
        "titles" to """[{"title":"Movie","id":"$id","quality":"4K","year":"2026","series":false}]""")

    @Test fun acceptsOnlySafeCurrentDeviceTitles() {
        assertEquals(PushTitle(id, "Movie", "2026", "4K", false), pushBatch(data, device)?.titles?.single())
        assertNull(pushBatch(data, "different-device"))
        assertNull(pushBatch(data + ("ids" to "../file"), device))
        assertNull(pushBatch(data + ("titles" to "[]"), device))
        assertNull(pushBatch(data + ("titles" to data.getValue("titles").replace("Movie", "https://example.invalid")), device))
        assertNull(pushBatch(data + ("type" to "other"), device))
    }

    @Test fun seriesUsesTvSearchAndMatchingLandscapeOnly() {
        assertTrue(isPushBackdrop(500, 281))
        assertFalse(isPushBackdrop(500, 750))
        for (type in listOf("series", "tv")) {
            val payload = """[{"title":"Vision_Quest","id":"$id","quality":"4K","year":"2026","mediaType":"$type"}]"""
            val show = pushBatch(data + ("titles" to payload), device)!!.titles.single()
            val url = show.searchUrl("proxy.example")
            assertEquals("/3/search/tv", url.encodedPath)
            assertEquals("Vision Quest", url.queryParameter("query"))
            assertEquals("2026", url.queryParameter("first_air_date_year"))
            assertEquals("New series • 2026 • 4K", show.subtitle(1))
            val hits = org.json.JSONArray("""[
                {"name":"VisionQuest Interview","first_air_date":"2026-01-01","backdrop_path":"/wrong.jpg"},
                {"name":"VisionQuest","first_air_date":"1985-01-01","backdrop_path":"/old.jpg"},
                {"name":"VisionQuest","first_air_date":"2026-01-01","backdrop_path":"/wide.jpg"}]""")
            assertEquals(PushMatch("2026", "wide.jpg"), show.match(hits))
            val unknown = show.copy(year = "")
            val posterOnly = unknown.match(org.json.JSONArray("""[{"name":"VisionQuest","first_air_date":"2026-01-01","poster_path":"/poster.jpg"}]"""))
            assertNull(posterOnly?.backdrop)
            assertEquals("New series • 2026 • 4K", unknown.subtitle(1, posterOnly?.year))
        }
        val movie = pushBatch(data, device)!!.titles.single()
        assertEquals("/3/search/movie", movie.searchUrl("proxy.example").encodedPath)
        assertEquals("New movie • 2026 • 4K", movie.subtitle(1))
    }

    @Test fun catalogAndPushShareOnePersistentClaim() {
        val first = TitleHistory("")
        assertEquals(listOf(id), first.record(listOf(id, id)))
        val restored = TitleHistory(first.snapshot())
        assertTrue(restored.record(listOf(id)).isEmpty())
        assertEquals(listOf("0123456789abcdef"), restored.record(listOf(id, "0123456789abcdef")))
    }

    @Test fun deletionTargetsLegacyChannelsOnly() {
        assertEquals(4, obsoleteChannels.size)
        assertTrue(obsoleteChannels.containsAll(listOf("gdstream_archive_playback", "gdstream_update_downloads", "gdstream_updates")))
        assertTrue(NoticeChannel.values().none { it.id in obsoleteChannels })
    }
}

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

    @Test fun pushPrefersLocalizedWideTitleArtThenVotesAndResolution() {
        val match = PushTitle(id, "Ice Cream Man", "2026", "", false).match(org.json.JSONArray("""
            [{"id":123,"title":"Ice Cream Man","release_date":"2026-01-01","original_language":"ta","backdrop_path":"/default.jpg"}]
        """))!!
        for (series in listOf(true, false)) {
            val url = match.imagesUrl("proxy.example", series)!!
            assertEquals(if (series) "/3/tv/123/images" else "/3/movie/123/images", url.encodedPath)
            assertEquals("en,ta,null", url.queryParameter("include_image_language"))
        }
        val frames = org.json.JSONArray("""
            [{"iso_639_1":null,"width":3840,"height":2160,"vote_average":10,"file_path":"/neutral.jpg"},
             {"iso_639_1":"en","width":1920,"height":1080,"vote_average":9,"file_path":"/english.jpg"},
             {"iso_639_1":"ta","width":3840,"height":2160,"vote_average":5,"file_path":"/lower.jpg"},
             {"iso_639_1":"ta","width":1280,"height":720,"vote_average":7,"file_path":"/small.jpg"},
             {"iso_639_1":"ta","width":1920,"height":1080,"vote_average":7,"file_path":"/tamil.jpg"}]
        """)
        assertEquals("tamil.jpg", match.notificationBackdrop(frames))
        assertEquals("english.jpg", match.copy(originalLanguage = "fr").notificationBackdrop(frames))
        val tamilOnly = org.json.JSONArray().put(frames.get(0)).put(frames.get(4))
        assertEquals("tamil.jpg", match.copy(originalLanguage = "en").notificationBackdrop(tamilOnly))
        val englishOnly = org.json.JSONArray().put(frames.get(0)).put(frames.get(1))
        assertEquals("english.jpg", match.notificationBackdrop(englishOnly))
        val rejected = org.json.JSONArray("""[
          {"iso_639_1":"ta","width":500,"height":750,"file_path":"/portrait.jpg"},
          {"iso_639_1":"en","width":1920,"height":1080,"file_path":"/bad.svg"},
          {"iso_639_1":"fr","width":1920,"height":1080,"file_path":"/other.jpg"}]""")
        assertEquals("default.jpg", match.notificationBackdrop(rejected))
        assertEquals("neutral.jpg", match.notificationBackdrop(rejected.put(frames.get(0))))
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

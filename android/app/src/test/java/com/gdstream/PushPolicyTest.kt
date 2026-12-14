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

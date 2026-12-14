package com.gdstream

import org.junit.Assert.*
import org.junit.Test

class NoticePolicyTest {
    @Test fun channelsSeparateInterruptionsFromSilentWork() {
        assertEquals(setOf("onyx_new_releases", "onyx_downloads_complete", "onyx_updates"),
            NoticeChannel.values().filter { it.high }.map { it.id }.toSet())
        assertEquals(setOf("onyx_downloads_progress", "onyx_playback_service"),
            NoticeChannel.values().filterNot { it.high }.map { it.id }.toSet())
    }

    @Test fun routesCarryOpaqueSelectorsOnly() {
        val target = downloadNoticeKey("My film.mkv")
        for (kind in listOf("play", "details", "savedPlay", "savedDetails", "resume", "cancel", "pause")) {
            val route = NoticeRoute(kind, target)
            assertEquals(route, NoticeRoute.parse(route.action))
            assertFalse(route.action.contains("film"))
            assertNull(NoticeRoute.parse(route.action + "?token=example"))
        }
        assertNull(NoticeRoute.parse("com.gdstream.notice.play.https://example.invalid"))
        assertNull(NoticeRoute.parse(NoticeRoute("delete", target).action))
        assertTrue(NoticeRoute("install").isUpdate)
    }

    @Test fun staleTransferActionsCannotDeleteCompletedFiles() {
        val cancel = NoticeRoute("cancel")
        assertFalse(cancel.acceptsTransfer("completed", false))
        assertFalse(cancel.acceptsTransfer("completed", true))
        assertFalse(cancel.acceptsTransfer("downloading", true))
        assertTrue(NoticeRoute("pause").acceptsTransfer("downloading", false))
        assertTrue(NoticeRoute("resume").acceptsTransfer("paused", true))
    }

    @Test fun untrustedTitlesNeverDisplayUrlsOrCredentials() {
        for (input in listOf("https://example.invalid/file", "private.workers.dev", "Bearer sample",
            "X-GD-Shield: sample", "eyJsample.payload.signature", "ya29.sample", "Cookie: sample")) {
            assertEquals("Onyx", noticeText(input, "Onyx"))
        }
        assertEquals("Movie • 4K", noticeText("Movie • 4K", "Onyx"))
        assertEquals("poster.jpg", noticeArtwork("/t/p/w500/poster.jpg"))
        assertNull(noticeArtwork("poster.jpg?auth=test"))
    }
}

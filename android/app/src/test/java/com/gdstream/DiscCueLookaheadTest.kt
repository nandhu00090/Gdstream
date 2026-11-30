package com.gdstream

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.concurrent.Executor

class DiscCueLookaheadTest {
    private val work = ArrayDeque<Runnable>()
    private val publications = ArrayDeque<() -> Unit>()
    private var now = 9_000L
    private var result: String? = "preferred"
    private val status = mutableListOf<String>()
    private val cues = DiscCueLookahead<String, String>(4, Executor(work::addLast),
        publications::addLast, { now }, { result }) { _, _, state -> status += state }

    @Test fun readyBeforeStartIsTheOnlyChoice() {
        cues.offer("a", 10_000) { "bitmap" }
        work.removeFirst().run()
        publications.removeFirst()()
        now = 10_000
        assertEquals("preferred", cues.take("a").text)
        assertEquals(listOf("ready"), status)
    }

    @Test fun oneMillisecondLateAndFailedRecognitionBothLeaveTheDecodedBitmapReady() {
        cues.offer("late", 10_000) { "bitmap" }
        work.removeFirst().run()
        now = 11_000
        publications.removeFirst()()
        assertEquals(DiscCueLookahead.Choice("bitmap", null), cues.take("late"))
        result = null
        cues.offer("failed", 20_000) { "bitmap" }
        work.removeFirst().run()
        publications.removeFirst()()
        assertEquals(DiscCueLookahead.Choice("bitmap", null), cues.take("failed"))
        assertEquals(listOf("late", "unavailable"), status)
    }

    @Test fun onlyNearestPendingOcrRunsAndTemporaryPixelsAreReleasedOnMiss() {
        val released = mutableListOf<String>()
        val queue = DiscCueLookahead<String, String>(8, Executor(work::addLast), publications::addLast,
            { now }, { null }, keepDecodedFrame = false, releaseScratch = released::add) { _, _, _ -> }
        queue.offer("far", 30_000) { error("dropped") }
        queue.offer("near", 10_000) { "private pixels" }
        queue.offer("later", 20_000) { error("dropped") }
        work.single().run()
        publications.single()()
        assertEquals(listOf("private pixels"), released)
        assertEquals(DiscCueLookahead.Choice<String>(null, null), queue.take("near"))
    }

    @Test fun clearingDuringRecognitionCannotPublishToTheNextSessionEvenAtTheSamePts() {
        cues.offer("same", 10_000) { "old" }
        work.removeFirst().run()
        cues.clear()
        cues.offer("same", 10_000) { "new" }
        publications.removeFirst()()
        assertNull(cues.take("same").text)
        assertEquals(listOf("discarded"), status)
    }
}

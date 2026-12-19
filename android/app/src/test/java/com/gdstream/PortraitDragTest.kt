package com.gdstream

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PortraitDragTest {
    @Test fun tracksTheTouchedPixelAsThePictureShrinks() {
        for (y in listOf(0f, 100f, 200f)) {
            val drag = PortraitDrag(600f, .52f, y)
            for (dy in listOf(40f, 260f, 120f)) {
                val phase = drag.progress(3f, dy, 1)!!
                assertEquals(y + dy, phase * 600f + y * (1 - .52f * phase), .001f)
            }
            assertEquals(1f, drag.progress(0f, 900f, 1)!!, 0f)
            assertEquals(0f, drag.progress(0f, -30f, 1)!!, 0f)
        }
    }

    @Test fun horizontalAndMultiTouchGesturesCannotBecomeSwipeDowns() {
        val drag = PortraitDrag(600f, .52f, 30f)
        assertNull(drag.progress(0f, 5f, 1))
        assertNull(drag.progress(45f, 10f, 1))
        assertNull(drag.progress(0f, 150f, 1))
        val pinch = PortraitDrag(600f, .52f, 30f)
        assertNull(pinch.progress(0f, 130f, 2))
        assertNull(pinch.progress(0f, 280f, 1))
    }
}

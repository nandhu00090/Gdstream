package com.gdstream

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DiscDialogueBoundsTest {
    // Two synthetic lines with transparent margins on a DVD-size canvas. The same visible
    // lettering must qualify if a decoder emits only its cropped rectangle (PGS also does this).
    private fun box(y: Int, twoLines: Boolean, cropped: Boolean, split: Boolean = false): DiscDialogueBounds? {
        val height = if (twoLines) 45 else 20
        val x0 = if (cropped) 230 else 0
        val y0 = if (cropped) y else 0
        val w = if (cropped) 260 else 720
        val h = if (cropped) height else 480
        return DiscDialogueBounds.find(w, h, x0 / 720f, y0 / 480f, w / 720f, h / 480f) { row, pixels ->
            for (x in pixels.indices) {
                val dx = x + x0 - 230
                val dy = row + y0 - y
                pixels[x] = if (dx in 0 until 260 && (dx % 10 < 6 || dy % 25 == 10) &&
                    (!split || dx !in 75..185) && (dy in 0..19 || twoLines && dy in 25..44)) -1 else 0
            }
        }
    }

    @Test fun visibleInkIgnoresTransparentCanvasAndKeepsTwoLinesTogether() {
        assertEquals(DiscDialogueBounds(230, 350, 260, 45, 2), box(350, true, false))
        assertEquals(DiscDialogueBounds(0, 0, 260, 45, 2), box(350, true, true))
        assertEquals(DiscDialogueBounds(230, 380, 260, 20, 1), box(380, false, false))
    }

    @Test fun topCaptionsAndSeparatedGraphicsKeepTheirAuthoredPlacement() {
        assertNull(box(40, true, false))
        assertNull(box(370, false, true, split = true))
    }
}

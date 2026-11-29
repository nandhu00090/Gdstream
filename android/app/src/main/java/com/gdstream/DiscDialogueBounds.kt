package com.gdstream

import kotlin.math.abs

internal data class DiscDialogueBounds(val left: Int, val top: Int, val width: Int, val height: Int, val lines: Int) {
    companion object {
        /** Identify compact lower-centre dialogue using its visible ink on the authored canvas. */
        fun find(w: Int, h: Int, xFraction: Float, yFraction: Float, widthFraction: Float, heightFraction: Float,
                 readRow: (Int, IntArray) -> Unit): DiscDialogueBounds? {
            val pixels = IntArray(w)
            val rows = BooleanArray(h)
            val columns = BooleanArray(w)
            var left = w
            var right = -1
            var top = h
            var bottom = -1
            var inkArea = 0
            for (y in 0 until h) {
                readRow(y, pixels)
                for (x in 0 until w) if (pixels[x] ushr 24 >= 24) {
                    inkArea++
                    rows[y] = true
                    columns[x] = true
                    left = minOf(x, left)
                    right = maxOf(x, right)
                    top = minOf(y, top)
                    bottom = y
                }
            }
            if (right < left) return null
            val height = bottom - top + 1
            val width = right - left + 1
            val visibleTop = yFraction + heightFraction * top / h
            val visibleHeight = heightFraction * height / h
            val visibleWidth = widthFraction * width / w
            val center = xFraction + widthFraction * (left + width / 2f) / w
            if (visibleTop < .56f || visibleTop + visibleHeight < .69f || abs(center - .5f) > .11f ||
                visibleHeight !in 0.014f..0.21f || visibleWidth < .035f) return null

            var lines = 1
            var gap = 0
            for (y in top..bottom) {
                if (!rows[y]) gap++ else {
                    if (gap > height / 4) return null
                    if (gap > maxOf(1, height / 25)) lines++
                    gap = 0
                }
            }
            if (lines > 2 || inkArea.toFloat() / (width * height) > .82f || visibleWidth < visibleHeight * .65f) return null
            for (x in left..right) {
                gap = if (columns[x]) 0 else gap + 1
                if (gap > maxOf(height / lines, width / 6)) return null
            }
            return DiscDialogueBounds(left, top, width, height, lines)
        }
    }
}

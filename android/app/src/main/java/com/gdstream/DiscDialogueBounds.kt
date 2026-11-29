package com.gdstream

import kotlin.math.abs

internal data class DiscDialogueBounds(val left: Int, val top: Int, val width: Int, val height: Int, val lines: Int) {
    companion object {
        /** Identify compact lower-centre dialogue using its visible ink on the authored canvas. */
        fun find(w: Int, h: Int, xFraction: Float, yFraction: Float, widthFraction: Float, heightFraction: Float,
                 detectTouchingLines: Boolean = false, readRow: (Int, IntArray) -> Unit): DiscDialogueBounds? {
            val pixels = IntArray(w)
            val rows = IntArray(h)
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
                    rows[y]++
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
                if (rows[y] == 0) gap++ else {
                    if (gap > height / 4) return null
                    if (gap > maxOf(1, height / 25)) lines++
                    gap = 0
                }
            }
            if (detectTouchingLines && lines == 1 && hasTwoInkBands(rows, top, bottom)) lines = 2
            if (lines > 2 || inkArea.toFloat() / (width * height) > .82f || visibleWidth < visibleHeight * .65f) return null
            for (x in left..right) {
                gap = if (columns[x]) 0 else gap + 1
                if (gap > maxOf(height / lines, width / 6)) return null
            }
            return DiscDialogueBounds(left, top, width, height, lines)
        }

        /** Thick outlines can connect a descender to the next line. Require a sustained
         * central trough between two substantial rows of lettering. Dots and accents alone
         * have too little ink to count as a second line. */
        private fun hasTwoInkBands(rows: IntArray, top: Int, bottom: Int): Boolean {
            val height = bottom - top + 1
            if (height < 10) return false
            val middle = (top + height / 3)..(bottom - height / 3)
            val split = middle.minBy { rows[it] }
            val upper = top until split
            val lower = (split + 1)..bottom
            val upperPeak = upper.maxOf { rows[it] }
            val lowerPeak = lower.maxOf { rows[it] }
            val peak = minOf(upperPeak, lowerPeak)
            if (peak * 3 < maxOf(upperPeak, lowerPeak)) return false
            var lowRows = 0
            for (y in middle) {
                lowRows = if (rows[y] <= peak / 8) lowRows + 1 else 0
                if (lowRows >= maxOf(2, height / 30)) {
                    return upper.count { rows[it] >= upperPeak / 2 } >= height / 5 &&
                        lower.count { rows[it] >= lowerPeak / 2 } >= height / 5
                }
            }
            return false
        }
    }
}

/** Match the SRT ink height on the last line and reserve one baseline advance for each line above it. */
internal fun discFallbackHeight(lines: Int, glyphHeight: Int, baselineStep: Int, aspect: Float, maxWidth: Float): Float =
    minOf((glyphHeight + (lines - 1) * baselineStep).toFloat(), maxWidth / aspect)

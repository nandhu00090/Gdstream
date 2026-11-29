package com.gdstream

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ReplacementSpan
import androidx.media3.common.text.Cue
import androidx.media3.common.text.LanguageFeatureSpan
import kotlin.math.ceil

internal class DiscDialogue(val bitmap: Bitmap, val lines: Int, val left: Int = 0, val top: Int = 0) {
    companion object {
        fun from(cue: Cue, detectTouchingLines: Boolean = false): DiscDialogue? {
            val src = cue.bitmap ?: return null
            val box = DiscDialogueBounds.find(src.width, src.height, cue.position, cue.line, cue.size, cue.bitmapHeight, detectTouchingLines) { y, row ->
                src.getPixels(row, 0, src.width, 0, y, src.width, 1)
            } ?: return null
            val bitmap = Bitmap.createBitmap(src, box.left, box.top, box.width, box.height)
            return DiscDialogue(bitmap, box.lines, box.left, box.top)
        }
    }

    /** A bitmap fallback is inline ink in an ordinary unpositioned text cue. StaticLayout then
     * supplies exactly the SRT bottom padding, baseline, font metrics and zoom transformation. */
    fun fallback(pixelAspect: Float, availableWidth: Int, onDrawn: (Float, Float) -> Unit): Cue {
        val span = object : ReplacementSpan(), LanguageFeatureSpan {
            private val ink = Rect()
            private var reported = false
            private fun bounds(paint: Paint): RectF {
                paint.getTextBounds("Ag", 0, 2, ink)
                val lineStep = paint.fontMetricsInt.run { descent - ascent }
                val ratio = bitmap.width * pixelAspect / bitmap.height
                val maxWidth = (availableWidth - paint.textSize / 3).coerceAtLeast(1f)
                val height = discFallbackHeight(lines, ink.height(), lineStep, ratio, maxWidth)
                return RectF(0f, ink.bottom - height, height * ratio, ink.bottom.toFloat())
            }
            override fun getSize(paint: Paint, text: CharSequence, start: Int, end: Int, fm: Paint.FontMetricsInt?): Int {
                val box = bounds(paint)
                if (fm != null) {
                    paint.getFontMetricsInt(fm)
                    val extra = (lines - 1) * (fm.descent - fm.ascent)
                    fm.top -= extra
                    fm.ascent -= extra
                }
                return ceil(box.width()).toInt()
            }
            override fun draw(canvas: Canvas, text: CharSequence, start: Int, end: Int, x: Float, top: Int,
                              y: Int, bottom: Int, paint: Paint) {
                val box = bounds(paint)
                box.offset(x, y.toFloat())
                canvas.drawBitmap(bitmap, null, box, bitmapPaint)
                if (!reported) {
                    reported = true
                    onDrawn(box.width(), box.height())
                }
            }
        }
        val inline = SpannableString("\uFFFC").apply { setSpan(span, 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
        return Cue.Builder().setText(inline).build()
    }

    private val bitmapPaint = Paint(Paint.FILTER_BITMAP_FLAG)
}

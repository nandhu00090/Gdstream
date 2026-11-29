package com.gdstream

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions

/** Each instance is confined to its subtitle recognition worker. */
internal class DvdSubtitleOcr : AutoCloseable {
    private var recognizer: TextRecognizer? = null

    fun recognize(source: DvdSpu.Source): String {
        return try {
            val image = DvdProxy.bitmap(source) ?: return ""
            val client = recognizer ?: TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).also { recognizer = it }
            val page = ocrBitmap(image)
            try {
                Tasks.await(client.process(InputImage.fromBitmap(page, 0))).text
            } finally {
                page.recycle()
            }
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            throw java.io.InterruptedIOException("DVD subtitle recognition interrupted")
        } catch (error: Exception) {
            DebugLogger.log("DVD_SUB_OCR", isoFailureDetails(error))
            throw java.io.IOException("DVD subtitle recognition failed", error)
        }
    }

    /** Reject partial reads as well as empty ones. Global line order matters when ML Kit splits
     * the lower line into a separate text block. The caller owns timing and bitmap fallback. */
    fun recognizeDialogue(dialogue: DiscDialogue): String? {
        val glyphs = dialogue.bitmap
        val pixels = IntArray(glyphs.width * glyphs.height)
        glyphs.getPixels(pixels, 0, glyphs.width, 0, 0, glyphs.width, glyphs.height)
        val page = ocrPage(glyphs, pixels)
        try {
            val client = recognizer ?: TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).also { recognizer = it }
            val result = Tasks.await(client.process(InputImage.fromBitmap(page, 0)))
            val lines = result.textBlocks.flatMap { it.lines }.sortedBy { it.boundingBox?.centerY() }
            if (lines.size != dialogue.lines || lines.any { it.text.isBlank() || it.boundingBox == null ||
                    it.confidence < 0.65f }) return null
            val bounds = android.graphics.Rect()
            lines.forEach { bounds.union(checkNotNull(it.boundingBox)) }
            if (bounds.width() < (page.width - 32) * .80f || bounds.height() < (page.height - 32) * .72f) return null
            return lines.joinToString("\n") { it.text.trim() }.takeIf { value -> value.any { it.isLetterOrDigit() } }
        } finally {
            page.recycle()
        }
    }

    private fun ocrBitmap(image: DvdSpu.Bitmap): Bitmap {
        val glyphs = Bitmap.createBitmap(image.argb, image.width, image.height, Bitmap.Config.ARGB_8888)
        return try { ocrPage(glyphs, image.argb) } finally { glyphs.recycle() }
    }

    private fun ocrPage(glyphs: Bitmap, pixels: IntArray): Bitmap {
        val scale = if (glyphs.height < 64) 2 else 1
        val page = Bitmap.createBitmap(glyphs.width * scale + 32, glyphs.height * scale + 32, Bitmap.Config.ARGB_8888)
        val hasLightInk = pixels.any { Color.alpha(it) > 128 && Color.red(it) + Color.green(it) + Color.blue(it) > 384 }
        Canvas(page).apply {
            drawColor(if (hasLightInk) Color.BLACK else Color.WHITE)
            val box = android.graphics.Rect(16, 16, page.width - 16, page.height - 16)
            drawBitmap(glyphs, null, box, android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG))
        }
        return page
    }

    override fun close() { recognizer?.close() }
}

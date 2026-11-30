package com.gdstream

import android.graphics.Bitmap
import android.text.Layout
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.Consumer
import androidx.media3.extractor.text.CuesWithTiming
import androidx.media3.extractor.text.SubtitleParser
import androidx.media3.extractor.text.pgs.PgsParser

/** The decoded bitmap alone cannot distinguish an ordinary object from a forced sign or a
 * composition of several objects. Carry eligibility through Media3's cue serialization.
 * Text alignment is unused on a bitmap and survives the CueEncoder/CueDecoder round trip. */
internal class DiscPgsParserFactory(private val delegate: SubtitleParser.Factory,
                                    private val buffered: BufferedPgsDialogues? = null) : SubtitleParser.Factory by delegate {
    // PgsParser emits sample-relative groups with TIME_UNSET. sampleMetadata invokes parse
    // synchronously on this extractor, with the adjusted display-set PTS supplied by its reader.
    var sampleTimeUs = C.TIME_UNSET

    override fun create(format: Format): SubtitleParser {
        val parser = delegate.create(format)
        if (format.sampleMimeType != MimeTypes.APPLICATION_PGS || !isEnglish(format.language) ||
            format.selectionFlags and C.SELECTION_FLAG_FORCED != 0) return parser
        return object : SubtitleParser by parser {
            override fun parse(data: ByteArray, offset: Int, length: Int, outputOptions: SubtitleParser.OutputOptions,
                               output: Consumer<CuesWithTiming>) {
                if (!singleOrdinaryObject(data, offset, length)) {
                    parser.parse(data, offset, length, outputOptions, output)
                    return
                }
                parser.parse(data, offset, length, outputOptions) { group ->
                    val cue = group.cues.singleOrNull()
                    val original = cue?.bitmap
                    val dialogue = cue?.let { DiscDialogue.from(it) }
                    if (cue == null || original == null || dialogue == null) output.accept(group)
                    else {
                        // Keep the same authored image after trimming its transparent border.
                        // ALIGN_NORMAL marks one dialogue line and ALIGN_CENTER marks two.
                        // This replacement group contains exactly one object, so its z-index
                        // has no visual effect. Use it to identify the exact sample after Media3
                        // serializes the bitmap, even if a re-extraction reuses the same PTS.
                        val track = format.id
                        val token = if (buffered != null && track != null && sampleTimeUs != C.TIME_UNSET &&
                            buffered.accepts(track, length)) {
                            val decode = ocrSample(data.copyOfRange(offset, offset + length), dialogue)
                            buffered.buffer(track, sampleTimeUs, length, decode)
                        } else null
                        val trimmed = cue.buildUpon().setBitmap(dialogue.bitmap).setZIndex(token ?: cue.zIndex)
                            .setPosition(cue.position + dialogue.left * cue.size / original.width)
                            .setLine(cue.line + dialogue.top * cue.bitmapHeight / original.height, cue.lineType)
                            .setSize(dialogue.bitmap.width * cue.size / original.width)
                            .setBitmapHeight(dialogue.bitmap.height * cue.bitmapHeight / original.height)
                            .setTextAlignment(if (dialogue.lines == 1) Layout.Alignment.ALIGN_NORMAL else Layout.Alignment.ALIGN_CENTER)
                            .build()
                        if (original !== dialogue.bitmap) original.recycle()
                        output.accept(CuesWithTiming(listOf(trimmed), group.startTimeUs, group.durationUs))
                    }
                }
            }
        }
    }

    // Only the packet and crop geometry survive extraction. OCR owns its decoded pixels.
    private fun ocrSample(packet: ByteArray, dialogue: DiscDialogue): () -> DiscDialogue? {
        val x = dialogue.left
        val y = dialogue.top
        val width = dialogue.bitmap.width
        val height = dialogue.bitmap.height
        val lines = dialogue.lines
        return {
            var glyphs: DiscDialogue? = null
            PgsParser().parse(packet, SubtitleParser.OutputOptions.allCues()) { group ->
                group.cues.singleOrNull()?.bitmap?.let { image ->
                    try {
                        glyphs = DiscDialogue(Bitmap.createBitmap(image, x, y, width, height), lines)
                    } finally {
                        if (image !== glyphs?.bitmap) image.recycle()
                    }
                }
            }
            glyphs
        }
    }

    companion object {
        fun isEnglish(language: String?) = language?.substringBefore('-')?.lowercase() in setOf("eng", "en")

        internal fun singleOrdinaryObject(data: ByteArray, offset: Int, length: Int): Boolean {
            var at = offset
            val end = offset + length
            var single = false
            fun byte(i: Int) = data[i].toInt() and 255
            while (at + 3 <= end) {
                val type = byte(at)
                val size = (byte(at + 1) shl 8) or byte(at + 2)
                at += 3
                if (size > end - at) return false
                if (type == 0x16) {
                    if (single || size != 19 || byte(at + 10) != 1 || byte(at + 14) and 0xc0 != 0) return false
                    single = true
                }
                if (type == 0x80) return single && size == 0 && at == end
                at += size
            }
            return false
        }
    }
}

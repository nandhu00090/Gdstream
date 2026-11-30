package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.TrackOutput
import androidx.media3.extractor.ts.ElementaryStreamReader
import androidx.media3.extractor.ts.TsPayloadReader
import java.io.ByteArrayOutputStream

/** HDMV carries PGS segments without the SUP file's PG/timestamp prefix. */
internal class BluRayPgsReader(private val tracks: List<BluRayStream>, private val language: String?,
                               private val beforeSample: (Long) -> Unit = {}) : ElementaryStreamReader {
    private lateinit var output: TrackOutput
    private val display = ByteArrayOutputStream()
    private val header = ByteArray(3)
    private var headerBytes = 0
    private var remaining = 0
    private var segmentTimeUs = C.TIME_UNSET
    private var discardPes = false
    private var timeUs = C.TIME_UNSET
    private var displayTimeUs = C.TIME_UNSET
    override fun createTracks(extractorOutput: ExtractorOutput, idGenerator: TsPayloadReader.TrackIdGenerator) {
        idGenerator.generateNewId()
        val pgsTracks = tracks.filter { it.type == 0x90 }
        val idx = pgsTracks.indexOfFirst { it.pid == idGenerator.trackId }
        val track = if (idx >= 0) pgsTracks[idx] else tracks.firstOrNull { it.pid == idGenerator.trackId }
        val rawLang = (track?.language?.takeIf { it.isNotBlank() && it != "und" } ?: language?.takeIf { it.isNotBlank() && it != "und" })
        val resolvedLang = rawLang?.let { bluRayLanguage(it) } ?: "Unknown"
        val label = if (resolvedLang == "Unknown") "PGS Subtitle ${(if (idx >= 0) idx else 0) + 1}" else "$resolvedLang • PGS"
        DebugLogger.log("ISO_SUBTITLE_BIND", "pid=${idGenerator.trackId} language=${rawLang ?: "und"} label=$label mime=${MimeTypes.APPLICATION_PGS}")
        output = extractorOutput.track(idGenerator.trackId, C.TRACK_TYPE_TEXT)
        output.format(Format.Builder().setId(idGenerator.trackId.toString()).setSampleMimeType(MimeTypes.APPLICATION_PGS)
            .setLanguage(rawLang).setLabel(label)
            .setContainerMimeType(MimeTypes.VIDEO_MP2T).build())
    }
    override fun seek() {
        headerBytes = 0
        remaining = 0
        display.reset()
        timeUs = C.TIME_UNSET
        displayTimeUs = C.TIME_UNSET
        discardPes = false
    }

    // PesReader strips the entire (possibly split) PES header and adjusts the 33-bit 90 kHz PTS
    // on the same clock as the video. Latch it at the first byte of the composition segment.
    override fun packetStarted(pesTimeUs: Long, flags: Int) {
        timeUs = pesTimeUs
        discardPes = false
    }

    override fun consume(data: ParsableByteArray) {
        while (data.bytesLeft() > 0) {
            if (discardPes) { data.skipBytes(data.bytesLeft()); return }
            if (headerBytes < 3) {
                if (headerBytes == 0) segmentTimeUs = timeUs
                val count = minOf(3 - headerBytes, data.bytesLeft())
                data.readBytes(header, headerBytes, count)
                headerBytes += count
                if (headerBytes < 3) return
                val type = header[0].toInt() and 255
                remaining = ((header[1].toInt() and 255) shl 8) or (header[2].toInt() and 255)
                if (type == 0x16) {
                    display.reset()
                    displayTimeUs = segmentTimeUs
                }
                if (type !in 0x14..0x18 && type != 0x80 || type == 0x80 && remaining != 0 ||
                    display.size() + 3 + remaining > 4 * 1024 * 1024) {
                    seek()
                    discardPes = true
                    continue
                }
                if (displayTimeUs != C.TIME_UNSET) display.write(header)
            }
            val count = minOf(remaining, data.bytesLeft())
            if (displayTimeUs != C.TIME_UNSET) display.write(data.data, data.position, count)
            data.skipBytes(count)
            remaining -= count
            if (remaining == 0) {
                if (header[0] == 0x80.toByte() && displayTimeUs != C.TIME_UNSET) {
                    val sample = display.toByteArray()
                    output.sampleData(ParsableByteArray(sample), sample.size)
                    beforeSample(displayTimeUs)
                    output.sampleMetadata(displayTimeUs, C.BUFFER_FLAG_KEY_FRAME, sample.size, 0, null)
                    display.reset()
                    displayTimeUs = C.TIME_UNSET
                }
                headerBytes = 0
            }
        }
    }
    override fun packetFinished(isEndOfInput: Boolean) {}
}

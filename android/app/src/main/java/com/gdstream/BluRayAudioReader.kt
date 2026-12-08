package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.DtsUtil
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.TrackOutput
import androidx.media3.extractor.ts.ElementaryStreamReader
import androidx.media3.extractor.ts.TsPayloadReader

/** A bounded elementary stream queue; PES/TS boundaries need not coincide with audio frames. */
internal abstract class BluRayAudioReader(private val tracks: List<BluRayAudio>, private val language: String?) : ElementaryStreamReader {
    protected data class Frame(val consumed: Int, val data: ByteArray, val format: Format, val durationUs: Long)
    private var buffer = ByteArray(8192)
    private var length = 0
    private var absoluteStart = 0L
    private val timestamps = java.util.ArrayDeque<Pair<Long, Long>>()
    private var timeUs = C.TIME_UNSET
    private lateinit var output: TrackOutput
    private var id = ""
    private var track: BluRayAudio? = null
    private var trackIndex = 0
    private var lastFormat: Format? = null
    protected abstract fun frame(data: ByteArray, length: Int, end: Boolean): Frame?
    override fun createTracks(extractorOutput: ExtractorOutput, idGenerator: TsPayloadReader.TrackIdGenerator) {
        idGenerator.generateNewId()
        id = idGenerator.formatId
        val idx = tracks.indexOfFirst { it.pid == idGenerator.trackId }
        trackIndex = if (idx >= 0) idx else 0
        track = if (idx >= 0) tracks[idx] else null
        output = extractorOutput.track(idGenerator.trackId, C.TRACK_TYPE_AUDIO)
    }
    protected open fun resetFrameState() {}
    override fun seek() { resetFrameState(); length = 0; absoluteStart = 0; timestamps.clear(); timeUs = C.TIME_UNSET }
    override fun packetStarted(pesTimeUs: Long, flags: Int) {
        if (pesTimeUs != C.TIME_UNSET) timestamps.addLast((absoluteStart + length) to pesTimeUs)
    }
    override fun consume(data: ParsableByteArray) {
        val count = data.bytesLeft()
        require(length.toLong() + count <= 2 * 1024 * 1024) { "Blu-ray audio frame exceeds 2 MiB" }
        if (length + count > buffer.size) buffer = buffer.copyOf(maxOf(length + count, buffer.size * 2))
        data.readBytes(buffer, length, count)
        length += count
        drain(false)
    }
    override fun packetFinished(isEndOfInput: Boolean) { if (isEndOfInput) drain(true) }
    private fun drain(end: Boolean) {
        while (length > 0) {
            val frame = frame(buffer, length, end) ?: return
            require(frame.consumed in 1..length)
            while (timestamps.isNotEmpty() && timestamps.first.first <= absoluteStart) timeUs = timestamps.removeFirst().second
            if (frame.data.isNotEmpty()) {
                val channels = audioChannelLabel(frame.format.channelCount)
                val label = track?.displayLabel(trackIndex, channels)
                val resolvedLang = (track?.language?.takeIf { it.isNotBlank() && it != "und" } ?: language?.takeIf { it.isNotBlank() && it != "und" })
                val format = frame.format.buildUpon().setId(id).setLanguage(resolvedLang)
                    .setLabel(label).setContainerMimeType(MimeTypes.VIDEO_MP2T).build()
                if (format != lastFormat) {
                    output.format(format)
                    lastFormat = format
                    DebugLogger.log("ISO_AUDIO_FORMAT", "pid=$id mime=${format.sampleMimeType} channels=${format.channelCount} rate=${format.sampleRate} language=${format.language} label=${format.label}")
                }
                if (timeUs != C.TIME_UNSET) {
                    output.sampleData(ParsableByteArray(frame.data), frame.data.size)
                    output.sampleMetadata(timeUs, C.BUFFER_FLAG_KEY_FRAME, frame.data.size, 0, null)
                    timeUs += frame.durationUs
                }
            }
            length -= frame.consumed
            absoluteStart += frame.consumed
            buffer.copyInto(buffer, 0, frame.consumed, frame.consumed + length)
        }
    }
}

internal class HdmvPcmReader(tracks: List<BluRayAudio>, language: String?) : BluRayAudioReader(tracks, language) {
    override fun frame(data: ByteArray, length: Int, end: Boolean): Frame? {
        if (length < 4) return null
        val bytes = ((data[0].toInt() and 255) shl 8) or (data[1].toInt() and 255)
        val layout = try { HdmvPcm.layout(data) } catch (_: Exception) {
            return Frame(1, ByteArray(0), Format.Builder().build(), 0)
        }
        if (bytes == 0 || bytes % layout.frameBytes != 0)
            return Frame(1, ByteArray(0), Format.Builder().build(), 0)
        if (length < bytes + 4) return null
        val decoded = HdmvPcm.decode(data.copyOfRange(4, bytes + 4), layout)
        val format = Format.Builder().setSampleMimeType(MimeTypes.AUDIO_RAW).setChannelCount(layout.channels.size)
            .setSampleRate(layout.rate).setPcmEncoding(if (layout.bytesPerSample == 2) C.ENCODING_PCM_16BIT else C.ENCODING_PCM_24BIT).build()
        return Frame(bytes + 4, decoded, format, (bytes / layout.frameBytes).toLong() * 1_000_000 / layout.rate)
    }
}

/** Keep the core and its EXTSS together: decoding them as separate samples discards MA residuals. */
internal class BluRayDtsReader(
    private val hd: Boolean, tracks: List<BluRayAudio>, language: String?,
    private val coreOnly: Boolean = false, private val requiresCore: Boolean = hd
) : BluRayAudioReader(tracks, language) {
    private val empty = ByteArray(0)
    private val noFormat = Format.Builder().build()
    private var knownFormat: Format? = null
    private var knownDuration = 0L
    private var neededBytes = 4
    private fun waitFor(count: Int): Frame? { neededBytes = count; return null }
    override fun resetFrameState() { knownFormat = null; knownDuration = 0L; neededBytes = 4 }
    private fun skip(count: Int) = Frame(count, empty, noFormat, 0)
    private fun type(data: ByteArray, at: Int): Int {
        var sync = 0
        repeat(4) { sync = (sync shl 8) or (data[at + it].toInt() and 255) }
        return DtsUtil.getFrameType(sync)
    }

    // Only the fixed EXTSS prefix is needed to skip its XLL payload, including
    // assets whose full HD presentation header is unsupported by Media3.
    private fun extensionSize(data: ByteArray, at: Int): Int {
        val prefix = data.copyOfRange(at, at + 10)
        if (prefix[0] == 0x25.toByte()) {
            for (i in prefix.indices step 2) {
                val first = prefix[i]; prefix[i] = prefix[i + 1]; prefix[i + 1] = first
            }
        }
        val bits = androidx.media3.common.util.ParsableBitArray(prefix)
        bits.skipBits(42)
        val wide = bits.readBit()
        val header = bits.readBits(if (wide) 12 else 8) + 1
        val size = bits.readBits(if (wide) 20 else 16) + 1
        require(header in 10..size)
        return size
    }

    private fun extensionFormat(data: ByteArray, at: Int): DtsUtil.DtsHeader? {
        val headerSize = DtsUtil.parseDtsHdHeaderSize(data.copyOfRange(at, at + 10))
        return try { DtsUtil.parseDtsHdHeader(data.copyOfRange(at, at + headerSize)) }
        catch (_: java.io.IOException) { null }
        catch (_: RuntimeException) { null }
    }

    override fun frame(data: ByteArray, length: Int, end: Boolean): Frame? {
        if (length < 4 || length < neededBytes && !end) return null
        neededBytes = 4
        return try { parseFrame(data, length, end) }
        catch (_: IllegalArgumentException) { skip(1) }
        catch (_: IndexOutOfBoundsException) { skip(1) }
    }

    private fun parseFrame(data: ByteArray, length: Int, end: Boolean): Frame? {
        when (type(data, 0)) {
            DtsUtil.FRAME_TYPE_EXTENSION_SUBSTREAM -> {
                if (length < 10) return waitFor(10)
                val size = extensionSize(data, 0)
                if (length < size) return if (end) skip(length) else waitFor(size)
                if (requiresCore || coreOnly) return skip(size)
                // DTS Express permits an independent extension-only presentation.
                val ext = extensionFormat(data, 0)
                val format = if (ext != null && ext.channelCount > 0 && ext.sampleRate > 0)
                    Format.Builder().setSampleMimeType(MimeTypes.AUDIO_DTS_HD)
                        .setChannelCount(ext.channelCount).setSampleRate(ext.sampleRate).build() else knownFormat ?: return skip(size)
                knownFormat = format
                if (ext != null && ext.frameDurationUs > 0) knownDuration = ext.frameDurationUs
                return Frame(size, data.copyOf(size), format, knownDuration)
            }
            DtsUtil.FRAME_TYPE_CORE -> Unit
            else -> {
                // Preserve the last three bytes for a sync split between PES packets.
                var next = 1
                while (next + 4 <= length && type(data, next) !in DtsUtil.FRAME_TYPE_CORE..DtsUtil.FRAME_TYPE_EXTENSION_SUBSTREAM) next++
                return skip(next)
            }
        }
        if (length < 18) return waitFor(18)
        // Media3 removes two padding bits per 14-bit word before parsing the format.
        val header = data.copyOf(18)
        val core = DtsUtil.parseDtsFormat(header, null, null, 0, MimeTypes.VIDEO_MP2T, null)
        require(core.sampleRate > 0 && core.channelCount > 0)
        val size = DtsUtil.getDtsFrameSize(header)
        require(size >= 18)
        if (length < size) return waitFor(size)
        val duration = DtsUtil.parseDtsAudioSampleCount(header).toLong() * 1_000_000 / core.sampleRate
        var format = core
        var consumed = size
        if (hd && !coreOnly) {
            val aligned = (size + 3) and -4
            if (length < size + 4 && !end) return waitFor(size + 4)
            val extAt = when {
                length >= size + 4 && type(data, size) == DtsUtil.FRAME_TYPE_EXTENSION_SUBSTREAM -> size
                aligned != size && length < aligned + 4 && !end -> return waitFor(aligned + 4)
                aligned != size && length >= aligned + 4 && type(data, aligned) == DtsUtil.FRAME_TYPE_EXTENSION_SUBSTREAM -> aligned
                else -> -1
            }
            if (extAt >= 0) {
                if (length < extAt + 10 && !end) return waitFor(extAt + 10)
                if (length >= extAt + 10) {
                    val extSize = try { extensionSize(data, extAt) } catch (_: IllegalArgumentException) { 0 }
                    if (length < extAt + extSize && !end) return waitFor(extAt + extSize)
                    if (extSize > 0 && length >= extAt + extSize) {
                        consumed = extAt + extSize
                        val ext = extensionFormat(data, extAt)
                        if (ext != null && ext.channelCount > 0 && ext.sampleRate > 0)
                            format = core.buildUpon().setChannelCount(ext.channelCount).setSampleRate(ext.sampleRate).build()
                    }
                }
            }
            format = format.buildUpon().setSampleMimeType(MimeTypes.AUDIO_DTS_HD).build()
        }
        knownFormat = format
        knownDuration = duration
        return Frame(consumed, data.copyOf(consumed), format, duration)
    }
}

/** TrueHD access units interleaved with independent AC-3 syncframes on the HDMV PID. */
internal class BluRayTrueHdReader(tracks: List<BluRayAudio>, language: String?) : BluRayAudioReader(tracks, language) {
    private var format: Format? = null
    private var duration = 0L
    override fun resetFrameState() { format = null; duration = 0L }
    override fun frame(data: ByteArray, length: Int, end: Boolean): Frame? {
        fun skip(n: Int) = Frame(n, ByteArray(0), Format.Builder().build(), 0)
        if (length < 10) return null
        if (data[0] == 0x0b.toByte() && data[1] == 0x77.toByte()) {
            val size = androidx.media3.extractor.Ac3Util.parseAc3SyncframeSize(data)
            if (size <= 0) return skip(1)
            return if (length < size) null else skip(size)
        }
        val major = data[4] == 0xf8.toByte() && data[5] == 0x72.toByte() &&
            data[6] == 0x6f.toByte() && data[7] == 0xba.toByte()
        if (format == null && !major) {
            val next = (1 until length - 9).firstOrNull { at ->
                data[at + 4] == 0xf8.toByte() && data[at + 5] == 0x72.toByte() &&
                    data[at + 6] == 0x6f.toByte() && data[at + 7] == 0xba.toByte()
            }
            return skip(next ?: (length - 9))
        }
        val size = (((data[0].toInt() and 15) shl 8) or (data[1].toInt() and 255)) * 2
        if (size < 10) { resetFrameState(); return skip(1) }
        if (length < size) return null
        if (major) {
            if (size < 32) { resetFrameState(); return skip(1) }
            val rateCode = (data[8].toInt() ushr 4) and 15
            if ((rateCode and 7) > 2) { resetFrameState(); return skip(1) }
            val rate = (if (rateCode and 8 != 0) 44100 else 48000) shl (rateCode and 7)
            val map2 = ((data[10].toInt() and 31) shl 8) or (data[11].toInt() and 255)
            val map1 = ((data[9].toInt() and 15) shl 1) or ((data[10].toInt() ushr 7) and 1)
            val map = if (map2 != 0) map2 else map1
            val counts = intArrayOf(2, 1, 1, 2, 2, 2, 2, 1, 1, 2, 2, 1, 1)
            val channels = counts.indices.sumOf { if (map and (1 shl it) != 0) counts[it] else 0 }
            if (channels == 0) { resetFrameState(); return skip(size) }
            format = Format.Builder().setSampleMimeType(MimeTypes.AUDIO_TRUEHD)
                .setSampleRate(rate).setChannelCount(channels).build()
            duration = (40L shl (rateCode and 7)) * 1_000_000 / rate
        }
        return Frame(size, data.copyOf(size), format!!, duration)
    }
}

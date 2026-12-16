package com.gdstream

import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.os.Build
import androidx.media3.common.C
import androidx.media3.common.DataReader
import androidx.media3.common.Format
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.*
import androidx.media3.extractor.ts.*
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

internal object DvdProxy {
    private external fun hasDecoder(): Boolean
    private external fun open(encoder: String, color: Int, width: Int, height: Int, fps: Double, basePts90k: Long, intraOnly: Boolean): Long
    private external fun encode(handle: Long, bytes: ByteArray?, mux: DvdTsMux, boundary: Boolean, last: Boolean): Long
    private external fun close(handle: Long)

    private external fun openAudio(substream: Int): Long
    private external fun convertAudio(handle: Long, data: ByteArray, start: Int, size: Int, last: Boolean): ByteArray
    private external fun closeAudio(handle: Long)
    private external fun decodeSpu(data: ByteArray, palette: IntArray, width: Int, height: Int, bitmap: Boolean): Any?

    fun bitmap(source: DvdSpu.Source) =
        decodeSpu(source.packet, source.palette, 720, source.canvasHeight, true) as? DvdSpu.Bitmap

    fun canDecodeMpeg2(info: Map<String, Any>?): Boolean {
        val width = (info?.get("width") as? Number)?.toInt() ?: 720
        val height = (info?.get("height") as? Number)?.toInt() ?: 480
        val format = android.media.MediaFormat.createVideoFormat("video/mpeg2", width, height)
        return MediaCodecList(MediaCodecList.REGULAR_CODECS).findDecoderForFormat(format) != null
    }

    data class Encoder(val name: String, val color: Int)
    fun encoder(width: Int, height: Int): Encoder? {
        if (!runCatching { hasDecoder() }.getOrDefault(false)) return null
        val codecs = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
        var softwareFallback: Encoder? = null
        for (codec in codecs) {
            if (!codec.isEncoder || !codec.supportedTypes.contains("video/avc")) continue
            val isHw = if (Build.VERSION.SDK_INT >= 29) codec.isHardwareAccelerated else
                !codec.name.startsWith("OMX.google.") && !codec.name.startsWith("c2.android.")
            val caps = codec.getCapabilitiesForType("video/avc")
            if (caps.videoCapabilities?.isSizeSupported(width, height) != true) continue
            val color = listOf(MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar,
                MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar).firstOrNull { it in caps.colorFormats }
            if (color != null) {
                if (isHw) return Encoder(codec.name, color)
                if (softwareFallback == null) softwareFallback = Encoder(codec.name, color)
            }
        }
        return softwareFallback
    }

    data class Segment(val start: Long, val end: Long, val durationUs: Long, val discontinuity: Boolean = false)
    fun playlist(segments: List<Segment>, pid: Int? = null, muxed: Boolean = false, subtitle: Int? = null) = buildString {
        val prefix = when {
            subtitle != null -> "dvd_sub_$subtitle"
            pid != null -> "dvd_pid_$pid"
            else -> "dvd"
        }
        val extension = if (subtitle != null) "vtt" else "ts"
        append("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n")
        append("#EXT-X-TARGETDURATION:${(segments.maxOf { it.durationUs } + 999999) / 1000000}\n")
        segments.forEachIndexed { index, segment ->
            if (index > 0 && segment.discontinuity) append("#EXT-X-DISCONTINUITY\n")
            append("#EXTINF:${java.math.BigDecimal.valueOf(segment.durationUs, 6)},\n${prefix}_$index.$extension${if (muxed) "?muxed=1" else ""}\n")
        }
        append("#EXT-X-ENDLIST\n")
    }.toByteArray()

    // Android hardware may expose a single AVC encoder. Keep the active stream warm
    // until another source or a non-sequential request takes ownership of it.
    private class Warm(val id: String, val sequence: Long, var next: Int, val mux: DvdTsMux) {
        var clockOrigin = 0L
        var playlistOriginUs = 0L
        var handle = 0L
        val tracks = TrackReaders(mux)
        fun closeEncoder() {
            if (handle != 0L) close(handle)
            handle = 0L
        }
    }
    @Volatile private var warm: Warm? = null
    // The single AVC handle, mux clock and delayed closes share one execution lane.
    // No JVM monitor spans a native call or a source read.
    private val codec = java.util.concurrent.ScheduledThreadPoolExecutor(1) { task ->
        Thread(task, "DVDCodec").apply { isDaemon = true }
    }.apply { removeOnCancelPolicy = true }

    fun onCodec(work: () -> Encoded): Encoded = try {
        codec.submit<Encoded> { work() }.get()
    } catch (error: ExecutionException) {
        throw error.cause ?: error
    }
    private var idleClose: java.util.concurrent.ScheduledFuture<*>? = null

    fun stop(streamId: String? = null) {
        val owner = warm ?: return
        if (streamId != null && owner.id != streamId) return
        codec.execute { if (warm === owner) release() }
    }

    private fun release() {
        val current = warm ?: return
        idleClose?.cancel(false)
        warm = null
        current.closeEncoder()
        current.tracks.reset()
    }

    data class Encoded(val bytes: ByteArray, val subtitles: DvdSubtitleWindow, val firstVideoPts: Long)

    fun transcode(data: ByteArray, info: Map<String, Any>, encoder: Encoder,
                  session: IsoReadSession, streamId: String, sequence: Long, segment: Int, boundary: Boolean, last: Boolean,
                  discontinuity: Boolean, offset: Long, playlistStartUs: Long,
                  subtitleLookahead: (Long, Int) -> ByteArray, sequenceHeader: () -> ByteArray?): Encoded {
        if (warm?.id != streamId || warm?.sequence != sequence || warm?.next != segment) release()
        val sequential = warm != null
        val state = warm ?: Warm(streamId, sequence, segment, DvdTsMux(DvdStreams.from(info))).also { warm = it }
        val streams = state.mux.streams
        val audioId = streams.programAt(offset).audio.getOrNull(streams.primary) ?: -1
        val source = sourceTiming(data, audioId)
        fun convertVideo(finish: Boolean, intraOnly: Boolean = false): Long {
            val fresh = state.handle == 0L
            if (fresh) {
                state.handle = open(encoder.name, encoder.color, (info.getValue("width") as Number).toInt(),
                    (info.getValue("height") as Number).toInt(), (info.getValue("frameRate") as Number).toDouble(),
                    state.mux.timing?.nextVideo ?: source.basePts, intraOnly)
                if (state.handle == 0L) throw IOException("DVD AVC encoder initialization failed")
            }
            state.mux.beginSegment(fresh)
            demuxVideo(data, if (fresh) sequenceHeader else { -> null }) { _, sample ->
                session.checkActive()
                encode(state.handle, sample, state.mux, false, false)
            }
            val end = encode(state.handle, null, state.mux, boundary, finish)
            if (state.mux.frames == 0) throw IOException("DVD segment produced no decodable video")
            if (finish) state.closeEncoder()
            return end
        }
        try {
            val nativeEnd = try { convertVideo(last) } catch (error: IOException) {
                state.closeEncoder()
                session.checkActive()
                // Some vendors reorder output or ignore request-sync. Retry this cut
                // with independent pictures and drain through EOS before publishing it.
                convertVideo(true, intraOnly = true)
            }
            // Commit audio and subtitle input once, after any video-only encoder retry.
            val height = (info.getValue("height") as Number).toInt()
            state.tracks.read(data, offset, source.basePts, height, discontinuity, last, session::checkActive)
            if (!last) state.tracks.completePending(offset + data.size, nativeEnd, height, subtitleLookahead)
            val overlay = mutableListOf<DvdSpu.Cue>()
            val result = state.mux.finish(source.basePts, nativeEnd, source.navDuration, overlay::add)
            val pts = checkNotNull(state.mux.timing)
            if (!sequential || discontinuity) {
                state.clockOrigin = pts.firstVideo
                state.playlistOriginUs = playlistStartUs
            }
            fun timeUs(tick: Long) = state.playlistOriginUs + (tick - state.clockOrigin) * 100 / 9
            val window = DvdSubtitleWindow(timeUs(pts.firstVideo), timeUs(pts.nextVideo), overlay)
            state.next = segment + 1
            if (last) release() else {
                idleClose?.cancel(false)
                idleClose = codec.schedule({
                    if (warm === state && state.next == segment + 1) state.closeEncoder()
                }, 30, TimeUnit.SECONDS)
            }
            DebugLogger.log("DVD_SEG_OK", "seg=$segment frames=${state.mux.frames} bytes=${result.size} warm=$sequential " +
                "pts90k=${pts.firstVideo}..${pts.lastVideo} nextVideo90k=${pts.nextVideo} firstAudio90k=${pts.firstAudio} nextAudio90k=${pts.nextAudio}")
            return Encoded(result, window, pts.firstVideo)
        } catch (error: Throwable) { release(); throw error }
    }

    /** Platform MPEG-2 playback can bypass the AVC mux. Read only the selected SPU PID
     * on that path, using the same IFO program mapping and 33-bit PES clock. */
    fun rawSubtitleWindow(segments: List<Segment>, starts: List<Long>, index: Int, streams: DvdStreams,
                          track: Int, height: Int, previous: DvdSubtitleWindow?, read: (Long, Int) -> ByteArray): DvdSubtitleWindow {
        val startUs = starts[index]
        val endUs = starts[index + 1]
        val cues = mutableListOf<DvdSpu.Cue>()
        fun closeAt(us: Long) {
            val last = cues.lastOrNull() ?: return
            if (last.stopUs > us) cues[cues.lastIndex] = last.copy(stopUs = us)
        }
        val sequential = previous?.endUs == startUs
        if (sequential && !segments[index].discontinuity) {
            val elapsed = startUs - checkNotNull(previous).startUs
            for (cue in previous.cues) {
                if (cue.stopUs > elapsed) cues.add(cue.copy(showUs = (cue.showUs - elapsed).coerceAtLeast(0),
                    stopUs = cue.stopUs - elapsed))
            }
        }
        var first = index
        while (!sequential && first > 0 && !segments[first].discontinuity && startUs - starts[first] < 10_000_000) first--
        val spu = DvdSpu()
        var packetPts = C.TIME_UNSET
        var program: DvdStreams.Program? = null
        fun consume(bytes: ByteArray, offset: Long, basePts: Long, originUs: Long, continuation: Boolean) {
            forEachPes(bytes) { id, from, end, pts ->
                if (id != 0xbd) return@forEachPes
                val active = streams.programAt(offset + from)
                if (active !== program) {
                    if (program != null) closeAt(originUs)
                    spu.reset()
                    program = active
                }
                if (active.subtitles.getOrNull(track) != (bytes[from].toInt() and 255)) return@forEachPes
                if (continuation && (!spu.pending || pts != C.TIME_UNSET && pts != packetPts)) {
                    spu.reset()
                    return@forEachPes
                }
                val newPts = pts.takeUnless { it == C.TIME_UNSET || spu.pending && it == packetPts }
                if (newPts != null) packetPts = newPts
                val us = newPts?.let {
                    val delta = ((it - basePts + (1L shl 32)) and 0x1ffffffffL) - (1L shl 32)
                    originUs + delta * 100 / 9
                }
                spu.consume(bytes, from + 1, end, if (continuation) null else us) emit@{ time, packet ->
                    val source = DvdSpu.Source(packet, active.clut, height)
                    val image = bitmap(source) ?: return@emit
                    val show = time + image.show * 100 / 9
                    closeAt(show)
                    val stop = if (image.stop > image.show) time + image.stop * 100 / 9 else Long.MAX_VALUE
                    cues.add(DvdSpu.Cue(track, show, stop, source))
                }
            }
        }
        for (i in first..index) {
            val segment = segments[i]
            val data = read(segment.start, Math.toIntExact(segment.end - segment.start))
            val origin = starts[i] - startUs
            consume(data, segment.start, sourceTiming(data, -1).basePts, origin, false)
        }
        var offset = segments[index].end
        val limit = minOf(segments.last().end, offset + 2L * 1024 * 1024)
        while (spu.pending && offset < limit) {
            val data = read(offset, minOf(limit - offset, 65536).toInt())
            if (data.isEmpty()) break
            consume(data, offset, 0, endUs - startUs, true)
            offset += data.size
        }
        return DvdSubtitleWindow(startUs, endUs, cues.filter { it.stopUs > 0 })
    }

    fun sequenceHeader(head: ByteArray): ByteArray? {
        val es = ByteArrayOutputStream()
        forEachPes(head) { id, start, end, _ -> if (id == 0xe0) es.write(head, start, end - start) }
        val bytes = es.toByteArray()
        var sequence = -1
        for (i in 0 until bytes.size - 3) {
            if (bytes[i] != 0.toByte() || bytes[i+1] != 0.toByte() || bytes[i+2] != 1.toByte()) continue
            when (bytes[i+3].toInt() and 255) {
                0xb3 -> sequence = i
                0xb8, 0 -> if (sequence >= 0) return bytes.copyOfRange(sequence, i)
            }
        }
        return null
    }

    private fun audioReader(emit: (Long, ByteArray) -> Unit): Ac3Reader {
        val output = object : ExtractorOutput {
            override fun endTracks() {}
            override fun seekMap(map: SeekMap) {}
            override fun track(id: Int, type: Int): TrackOutput = object : TrackOutput {
                val buffer = ByteArrayOutputStream()
                override fun format(format: Format) {}
                override fun sampleData(input: DataReader, length: Int, allowEndOfInput: Boolean, sampleDataPart: Int): Int =
                    throw IOException("Unexpected streaming sample")
                override fun sampleData(data: ParsableByteArray, length: Int, sampleDataPart: Int) {
                    buffer.write(data.data, data.position, length)
                    data.skipBytes(length)
                }
                override fun sampleMetadata(timeUs: Long, flags: Int, size: Int, offset: Int, cryptoData: TrackOutput.CryptoData?) {
                    val bytes = buffer.toByteArray()
                    val end = bytes.size - offset
                    emit(timeUs, bytes.copyOfRange(end - size, end))
                    buffer.reset()
                    buffer.write(bytes, end, offset)
                }
            }
        }
        return Ac3Reader(null, 0, "video/mpeg").apply { createTracks(output, TsPayloadReader.TrackIdGenerator(1, 1)) }
    }

    internal class TrackReaders(private val mux: DvdTsMux) {
        private val audio = List(maxOf(1, mux.streams.audio.size)) { i -> AudioTrack { us, bytes -> mux.audio(i, us, bytes) } }
        private val spu = List(mux.streams.subtitles.size) { DvdSpu() }
        private val packetPts = LongArray(spu.size) { C.TIME_UNSET }
        private var program: DvdStreams.Program? = null
        private var discovered = -1
        fun reset() {
            audio.forEach { it.reset() }
            spu.forEach { it.reset() }
            discovered = -1
        }

        private fun display(i: Int, tick: Long, packet: ByteArray, clut: IntArray, height: Int) {
            val canvasHeight = if (height == 288 || height == 576) 576 else 480
            (decodeSpu(packet, clut, 720, canvasHeight, false) as? DvdSpu.Display)?.let { image ->
                mux.subtitle(i, tick + image.show, image.stop.takeIf { it > image.show }?.plus(tick), image.segments,
                    DvdSpu.Source(packet, clut, canvasHeight))
            }
        }

        // A PES can straddle the cut even when its show time is still in this segment.
        // Peek only at continuations of those pending SPUs. Video and audio own their original cuts.
        fun completePending(offset: Long, videoEnd: Long, height: Int, read: (Long, Int) -> ByteArray) {
            val active = program ?: return
            val pending = spu.map { it.pendingBefore(videoEnd) }.toMutableList()
            var pos = offset
            while (pending.any { it != null } && pos - offset < 2L * 1024 * 1024) {
                val bytes = read(pos, 64 * 1024)
                if (bytes.isEmpty()) break
                forEachPes(bytes) { id, from, end, pts ->
                    if (id != 0xbd) return@forEachPes
                    val sub = bytes[from].toInt() and 255
                    active.subtitles.forEachIndexed { i, physical ->
                        val copy = pending[i]
                        if (copy != null && sub == physical) {
                            if (mux.streams.programAt(pos + from) !== active || pts != C.TIME_UNSET && pts != packetPts[i]) pending[i] = null
                            else copy.consume(bytes, from + 1, end, null) { tick, packet ->
                                display(i, tick, packet, active.clut, height)
                                pending[i] = null
                                spu[i].reset() // the next normal read will skip this continuation
                            }
                        }
                    }
                }
                pos += bytes.size
            }
        }

        fun read(data: ByteArray, offset: Long, sourceStart: Long, height: Int, discontinuity: Boolean,
                 last: Boolean, checkActive: () -> Unit) {
            if (discontinuity) {
                reset()
                mux.endSubtitles(mux.outputPts(sourceStart, sourceStart))
            }
            forEachPes(data) { id, start, end, pts ->
                if (id == 0xe0) return@forEachPes
                checkActive()
                val active = mux.streams.programAt(offset + start)
                if (program !== active) {
                    if (program != null) mux.endSubtitles(mux.outputPts(if (pts == C.TIME_UNSET) sourceStart else pts, sourceStart))
                    reset()
                    program = active
                }
                val sub = if (id == 0xbd) data[start].toInt() and 255 else id
                if (sub in 0x20..0x3f) {
                    active.subtitles.forEachIndexed { i, physical ->
                        if (sub != physical) return@forEachIndexed
                        val newPts = pts.takeUnless { it == C.TIME_UNSET || spu[i].pending && it == packetPts[i] }
                        if (newPts != null) packetPts[i] = newPts
                        spu[i].consume(data, start + 1, end, newPts?.let { mux.outputPts(it, sourceStart) }) { tick, packet ->
                            display(i, tick, packet, active.clut, height)
                        }
                    }
                } else {
                    val tick = if (pts != C.TIME_UNSET) pts else sourceStart
                    if (active.audio.isEmpty() && mux.streams.programs.isEmpty() && sub in 0x80..0x87) {
                        if (discovered < 0) discovered = sub
                        if (sub == discovered) audio[0].consume(sub, data, start, end, tick)
                    } else active.audio.forEachIndexed { i, physical ->
                        if (sub == physical) audio[i].consume(sub, data, start, end, tick)
                    }
                }
            }
            if (last) audio.forEach { it.finish() }
        }
    }

    private class AudioTrack(val emit: (Long, ByteArray) -> Unit) {
        private var ac3Reader: Ac3Reader? = null
        private fun reader() = ac3Reader ?: audioReader(emit).also { ac3Reader = it }
        private var handle = 0L
        private var firstPts: Long? = null
        private var delivered = false
        private fun output(bytes: ByteArray) {
            if (bytes.isEmpty()) return
            if (!delivered) reader().packetStarted(checkNotNull(firstPts) * 1000 / 90, 0)
            delivered = true
            reader().consume(ParsableByteArray(bytes))
        }
        fun consume(id: Int, data: ByteArray, start: Int, end: Int, pts: Long) {
            val mpeg = id in 0xc0..0xdf
            val payload = if (mpeg) start else start + 4
            if (payload >= end) return
            val pointer = if (mpeg) 1 else ((data[start + 2].toInt() and 255) shl 8) or (data[start + 3].toInt() and 255)
            val first = if (pointer > 0) minOf(end, payload + pointer - 1) else end
            if (id in 0x80..0x87) {
                // Complete any pending frame before applying the first new access unit's PTS.
                if (firstPts != null && first > payload)
                    reader().consume(ParsableByteArray(data, first).apply { position = payload })
                if (first == end) return
                firstPts = pts
                reader().packetStarted(pts * 1000 / 90, 0)
                reader().consume(ParsableByteArray(data, end).apply { position = first })
                reader().packetFinished(false)
            } else {
                // pcm_dvd needs the three-byte LPCM format header on *every* PES.
                val from = if (handle == 0L && id in 0x88..0x8f) first else payload
                if (from == end) return
                if (handle == 0L) { handle = openAudio(id); firstPts = pts }
                output(convertAudio(handle, data, from, end - from, false))
            }
        }
        fun finish() {
            if (handle != 0L) output(convertAudio(handle, ByteArray(0), 0, 0, true))
        }
        fun reset() {
            if (handle != 0L) closeAudio(handle)
            handle = 0
            ac3Reader = null
            firstPts = null
            delivered = false
        }
    }

    fun demuxVideo(data: ByteArray, sequenceHeader: () -> ByteArray? = { null }, video: (Long, ByteArray) -> Unit) {
        var firstVideo = true
        forEachPes(data) { id, start, end, pts ->
            if (id != 0xe0) return@forEachPes
            if (firstVideo) {
                firstVideo = false
                val hasHeader = end - start >= 4 && data[start] == 0.toByte() && data[start + 1] == 0.toByte() &&
                    data[start + 2] == 1.toByte() && data[start + 3] == 0xb3.toByte()
                if (!hasHeader) sequenceHeader()?.let { video(C.TIME_UNSET, it) }
            }
            video(pts, data.copyOfRange(start, end))
        }
    }

    /** PCI_GI.vobu_s_ptm is the low 32 bits of the first presentation time of a VOBU. */
    fun navStart(data: ByteArray, sector: Int = 0): Long? {
        fun code(offset: Int, id: Int) = ptm(data, sector + offset) == 0x100L + id
        if (sector < 0 || data.size - sector < 2048 || !code(0, 0xba) || !code(14, 0xbb) ||
            !code(0x26, 0xbf) || data[sector + 0x2c] != 0.toByte() ||
            !code(0x400, 0xbf) || data[sector + 0x406] != 1.toByte()) return null
        return ptm(data, sector + 0x39)
    }

    private fun ptm(data: ByteArray, pos: Int): Long =
        (pos until pos + 4).fold(0L) { n, i -> (n shl 8) or (data[i].toLong() and 255) }

    data class SourceTiming(val basePts: Long, val navDuration: Long)

    fun sourceTiming(data: ByteArray, audioId: Int): SourceTiming {
        var audioPts: Long? = null
        var videoPts: Long? = null
        var navDuration = 0L
        for (p in 0 until data.size - 2047 step 2048) {
            val start = navStart(data, p) ?: continue
            val duration = (ptm(data, p + 0x3d) - start).toInt()
            if (duration > 0) navDuration += duration
        }
        forEachPes(data) { id, start, _, pts ->
            if (pts != C.TIME_UNSET) {
                val substream = data[start].toInt() and 255
                val audio = if (id == 0xbd) substream == audioId || (audioId < 0 && substream in 0x80..0x87)
                    else id in 0xc0..0xdf && id == audioId
                if (audio && audioPts == null) audioPts = pts
                if (id == 0xe0 && videoPts == null) videoPts = pts
            }
        }
        return SourceTiming(videoPts ?: audioPts ?: navStart(data) ?: 0, navDuration)
    }

    private fun forEachPes(data: ByteArray, visit: (Int, Int, Int, Long) -> Unit) {
        fun u(p: Int) = data[p].toInt() and 255
        var p = 0
        while (p + 6 <= data.size) {
            if (u(p) != 0 || u(p + 1) != 0 || u(p + 2) != 1 || u(p + 3) < 0xb9) {
                p++
                continue
            }
            val id = u(p + 3)
            if (id == 0xba) {
                if (p + 14 > data.size) break
                p += if (u(p + 4) and 0xc0 == 0x40) 14 + (u(p + 13) and 7) else 12
                continue
            }
            if (id == 0xb9) { p += 4; continue }
            val end = p + 6 + (u(p + 4) shl 8) + u(p + 5)
            if (end > data.size) break
            if ((id == 0xe0 || id == 0xbd || id in 0xc0..0xdf) && p + 9 <= end) {
                var payload = p + 6
                var ptsOffset = -1
                if (u(payload) and 0xc0 == 0x80) {
                    if (u(p + 7) and 0x80 != 0 && u(p + 8) >= 5) ptsOffset = p + 9
                    payload = p + 9 + u(p + 8)
                } else {
                    while (payload < end && u(payload) == 0xff) payload++
                    if (payload < end && u(payload) and 0xc0 == 0x40) payload += 2
                    if (payload < end) {
                        val prefix = u(payload) ushr 4
                        if (prefix == 2 || prefix == 3) ptsOffset = payload
                        payload += when (prefix) { 2 -> 5; 3 -> 10; else -> 1 }
                    }
                }
                if (payload < end) {
                    val t = ptsOffset
                    val pts = if (t < 0 || t + 5 > payload) C.TIME_UNSET else
                        ((u(t).toLong() and 14) shl 29) or (u(t + 1).toLong() shl 22) or
                            ((u(t + 2).toLong() and 254) shl 14) or (u(t + 3).toLong() shl 7) or (u(t + 4) ushr 1).toLong()
                    visit(id, payload, end, pts)
                }
            }
            p = end
        }
    }

    data class Standalone(val info: Map<String, Any>, val segments: List<Segment>)

    fun standalone(head: ByteArray, tail: ByteArray, size: Long, fileName: String = ""): Standalone? {
        var first = C.TIME_UNSET
        var last = C.TIME_UNSET
        var width = 0
        var height = 0
        var audioId = -1
        var audioFormat = DiscAudio()
        forEachPes(head) { id, start, end, pts ->
            if (id == 0xe0) {
                if (first == C.TIME_UNSET && pts != C.TIME_UNSET) first = pts
                if (width == 0) for (p in start until end - 7) {
                    if (head[p] != 0.toByte() || head[p+1] != 0.toByte() || head[p+2] != 1.toByte() || head[p+3] != 0xb3.toByte()) continue
                    width = ((head[p+4].toInt() and 255) shl 4) or ((head[p+5].toInt() and 255) ushr 4)
                    height = ((head[p+5].toInt() and 15) shl 8) or (head[p+6].toInt() and 255)
                    break
                }
            } else if (id == 0xbd && start + 4 < end && audioId < 0 && (head[start].toInt() and 255) in 0x80..0x87) {
                audioId = head[start].toInt() and 255
                audioFormat = DiscAudio.probe(head.copyOfRange(start + 4, end), 0x81)
            }
        }
        forEachPes(tail) { id, _, _, pts -> if (id == 0xe0 && pts != C.TIME_UNSET) last = pts }
        if (first == C.TIME_UNSET || last == C.TIME_UNSET || height !in listOf(480, 576) || width !in listOf(352, 704, 720)) return null
        val span = last - first
        val duration = (span and 0x1ffffffffL) * 1000 / 90
        if (duration <= 0) return null
        val inferredLang = inferLanguageCodeFromName(fileName)
        val streams = mutableListOf(BluRayStream(0xe0, 2, format = if (height == 576) 2 else 1, rate = if (height == 576) 3 else 4))
        if (audioId >= 0) streams.add(BluRayStream(audioId, 0x81, language = inferredLang, layout = audioFormat.layout, kbps = audioFormat.kbps))
        val info = BluRayProfile(duration, emptyList(), emptyList(), streams).mediaInfo(size) +
            mapOf("ac3Substream" to audioId, "width" to width, "audioLanguageCode" to inferredLang)
        return Standalone(info, estimatedSegments(size, duration))
    }

    fun estimatedSegments(size: Long, duration: Long): List<Segment> {
        val sectors = size / 2048
        if (sectors == 0L || duration <= 0) return emptyList()
        val count = maxOf((duration + 3999999) / 4000000, (size + 6291455) / 6291456).coerceIn(1L, sectors)
        if (count > 100000) return emptyList()
        return (0 until count).map { i ->
            Segment(sectors * i / count * 2048, sectors * (i + 1) / count * 2048, duration * (i + 1) / count - duration * i / count)
        }
    }

    /** Standalone files lack the IFO VOBU map. Resolve the same neighboring boundary
     * on every seek by locating the next navigation pack in a bounded sector-aligned read. */
    fun navBoundary(file: IsoVirtualFile, offset: Long, fetch: (Long, Long) -> ByteArray): Long? {
        if (offset == 0L || offset >= file.size / 2048 * 2048) return offset
        val data = file.readRaw(offset, minOf(file.size - offset, 2L * 1024 * 1024).toInt(), fetch)
        for (p in 0 until data.size - 2047 step 2048) {
            if (navStart(data, p) != null) return offset + p
        }
        return null
    }
}

/** Share one result per timeline segment. Independent segments can fetch their inputs in
 * parallel. Only the prepared encode closures enter the ordered hardware codec lane. */
internal class DvdSegmentCache {
    private val flights = mutableMapOf<Pair<String, Int>, CompletableFuture<DvdProxy.Encoded>>()
    private var windowRevision = 0L
    private val cache = LinkedHashMap<Pair<String, Int>, DvdProxy.Encoded>(4, 0.75f, true)
    private val lastByRendition = mutableMapOf<Int?, Int>()
    private val worker = java.util.concurrent.Executors.newSingleThreadExecutor { task ->
        Thread(task, "DVDPretranscode").apply { isDaemon = true }
    }
    private var pending: Pair<Pair<String, Int>, IsoReadSession>? = null

    private var rangeOwner: Pair<String, IsoReadSession>? = null

    // The window outlives an individual HLS socket. Attach overlapping flights to
    // the new owner before detaching the previous one, even across small seeks.
    fun prime(id: String, enqueue: (IsoReadSession) -> Unit) = prime(id, null, null, enqueue)

    private fun prime(id: String, key: Pair<String, Int>?, generation: Long?, enqueue: (IsoReadSession) -> Unit) {
        val revision = synchronized(cache) {
            if (key != null && (lastRequest != key || generation != sequence)) return
            ++windowRevision
        }
        val owner = IsoReadSession(cancelOrphanedReads = true)
        val lease = ArchiveProxyStreams.registry.register(id, false, true, owner::cancel)
        owner.onCancel { lease.close() }
        try {
            enqueue(owner)
        } catch (error: Exception) {
            owner.cancel("DVD read-ahead failed")
            throw error
        }
        val stale = synchronized(cache) {
            if (revision != windowRevision) owner
            else rangeOwner?.second.also { rangeOwner = id to owner }
        }
        stale?.cancel("DVD window advanced")
    }

    private fun invalidateTimeline() {
        sequence++
        windowRevision++
        cache.clear()
        lastByRendition.clear()
        flights.clear()
    }

    private var lastRequest: Pair<String, Int>? = null
    private var sequence = 0L

    fun cancelPrefetch(id: String, reason: String = "DVD timeline seek") {
        val stale = synchronized(cache) {
            windowRevision++
            if (lastRequest?.first == id) {
                invalidateTimeline()
                lastRequest = null
            }
            listOfNotNull(
                pending?.takeIf { it.first.first == id }?.also { pending = null }?.second,
                rangeOwner?.takeIf { it.first == id }?.also { rangeOwner = null }?.second
            )
        }
        stale.forEach { it.cancel(reason) }
    }

    fun segment(id: String, index: Int, last: Int, session: IsoReadSession, prefetch: Boolean,
                shared: Boolean = false, rendition: Int? = null,
                readAhead: ((IsoReadSession) -> Unit)? = null, load: (Int, IsoReadSession, Long) -> () -> DvdProxy.Encoded): DvdProxy.Encoded {
        val key = id to index
        val next = id to index + 1
        var displaced: IsoReadSession? = null
        val requestSequence = synchronized(cache) {
            val previous = lastRequest
            // Audio, subtitle and video HTTP requests can arrive in different orders. A
            // trailing rendition can reuse the same encoded segment without resetting playback.
            val lane = lastByRendition[rendition]
            val seek = if (!shared) previous == null || index !in previous.second..previous.second + 1 else
                (lane != null && (index < lane || rendition == null && index > lane + 1)) ||
                    (key !in cache && key !in flights && previous != null && index !in previous.second..previous.second + 1)
            if (previous == null || id != previous.first || seek) {
                // A cached response may have been normalized on a different playback
                // timeline. Only retries and forward playback can reuse it.
                invalidateTimeline()
                displaced = pending?.second
                pending = null
            }
            lastByRendition[rendition] = index
            if (previous == null || id != previous.first || seek || index >= previous.second) lastRequest = key
            sequence
        }
        displaced?.cancel("DVD seek")
        // Start fetching N and N+1 before waiting for demand or the serial codec.
        // Trailing audio/subtitle requests must not roll the window backwards.
        session.checkActive()
        if (prefetch && readAhead != null) prime(id, key, requestSequence, readAhead)

        fun get(n: Int, owner: IsoReadSession): DvdProxy.Encoded {
            val part = id to n
            fun checkTimeline() {
                owner.checkActive()
                if (sequence != requestSequence) throw InterruptedIOException("DVD seek")
            }
            fun await(result: CompletableFuture<DvdProxy.Encoded>): DvdProxy.Encoded? {
                while (true) {
                    synchronized(cache) { checkTimeline() }
                    try { return result.get(100, TimeUnit.MILLISECONDS) }
                    catch (_: TimeoutException) { continue }
                    catch (_: ExecutionException) { return null } // Retry failed speculation on demand.
                }
            }
            while (true) {
                val mine = CompletableFuture<DvdProxy.Encoded>()
                val (current, previous) = synchronized(cache) {
                    checkTimeline()
                    cache[part]?.let { return it }
                    flights.getOrPut(part) { mine } to flights[id to (n - 1)]
                }
                if (current !== mine) {
                    val result = await(current) ?: continue
                    synchronized(cache) { checkTimeline() }
                    return result
                }
                try {
                    val encode = load(n, owner, requestSequence)
                    if (previous != null) await(previous)
                    val bytes = DvdProxy.onCodec {
                        synchronized(cache) { checkTimeline() }
                        encode()
                    }
                    synchronized(cache) {
                        checkTimeline()
                        cache[part] = bytes
                        val limit = if (shared) 8 else 2
                        while (cache.size > limit || cache.size > 1 && cache.values.sumOf { it.bytes.size.toLong() } > 32L * 1024 * 1024)
                            cache.remove(cache.entries.first().key)
                        flights.remove(part, mine)
                    }
                    mine.complete(bytes)
                    return bytes
                } catch (error: Throwable) {
                    synchronized(cache) { flights.remove(part, mine) }
                    mine.completeExceptionally(error)
                    throw error
                }
            }
        }
        val body = get(index, session)
        // Queue exactly one encode before serving the response. The hardware
        // encoder and its audio clock must consume the segments in order.
        if (prefetch && index < last) synchronized(cache) {
            session.checkActive()
            if (sequence == requestSequence && lastRequest == key && next !in cache && pending?.first != next) {
                val owner = IsoReadSession(cancelOrphanedReads = true)
                val lease = ArchiveProxyStreams.registry.register(id, false, true, owner::cancel)
                pending = next to owner
                worker.execute {
                    try { get(index + 1, owner) }
                    catch (error: Exception) {
                        if (!owner.isCancelled) DebugLogger.log("DVD_PREFETCH_ERR", "seg=${index + 1} ${isoFailureDetails(error)}")
                    } finally {
                        synchronized(cache) { if (pending?.second === owner) pending = null }
                        lease.close()
                        owner.cancel()
                    }
                }
            }
        }
        return body
    }
}

package com.gdstream

import androidx.media3.extractor.Ac3Util
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import java.io.OutputStream
import java.io.RandomAccessFile
import java.nio.channels.Channels
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/** CLPI positions already address the continuous 188-byte virtual TS, not physical M2TS bytes. */
internal class BluRayHls private constructor(val segments: List<Segment>, val audio: List<BluRayStream>,
    private val convertDts: Boolean = false, private val videoCodec: String? = null) {
    fun transcodes(pid: Int) = convertDts && audio.any { it.pid == pid && it.dts }
    private var lastVideoOffset = 0L
    @Synchronized fun videoSeek(index: Int): Boolean {
        val offset = segments[index].start
        val seek = kotlin.math.abs(offset - lastVideoOffset) > IsoChunkCache.HLS_TRAILING_BYTES
        lastVideoOffset = offset
        return seek
    }

    private val prefixes = mutableMapOf<Int?, ByteArray>()
    @Synchronized fun prefix(program: BluRayPsi.Program, streams: List<BluRayStream>, pid: Int?): ByteArray =
        prefixes.getOrPut(pid) { program.prefix(streams, pid, audio.isNotEmpty() && pid == null, pid != null && transcodes(pid)) }

    /** The rewritten PMT is authoritative for the video rendition, including any graphics PIDs. */
    private var videoPids: BooleanArray? = null
    @Synchronized private fun videoProgramPids(header: ByteArray): BooleanArray = videoPids ?: run {
        val program = BluRayPsi.program(header) ?: throw IOException("Invalid HLS video prefix")
        BooleanArray(8192).also { keep -> program.streams.forEach { keep[it.pid] = true } }
    }.also { videoPids = it }

    fun demux(index: Int, program: BluRayPsi.Program, streams: List<BluRayStream>, avc: StandaloneBdav.Avc?,
              size: Long, videoOutput: OutputStream, read: (Long, Int) -> ByteArray,
              encodeAc3: (ByteArray, ByteArray, Int) -> ByteArray): ByteArray {
        val segment = segments[index]
        val psi = prefix(program, streams, null)
        val (video, header) = avc?.videoSegment(segment, psi, size, read) ?: (segment to psi)
        videoOutput.write(header)
        val writer = VideoRendition(video, videoOutput, videoProgramPids(psi), program.pcrPid)
        val track = audio.first()
        val convert = transcodes(track.pid)
        val audioHeader = if (convert) program.prefix(streams, track.pid, false) else prefix(program, streams, track.pid)
        val data = segment.demuxAudio(audioHeader, track.pid, track.type, size, writer, read)
        if (!convert) return data
        val ac3Header = prefix(program, streams, track.pid)
        return if (data.size == audioHeader.size) ac3Header else encodeAc3(data, ac3Header, track.pid)
    }

    internal class VideoRendition(val range: Segment, private val output: OutputStream,
                                  private val keep: BooleanArray, private val pcrPid: Int) {
        fun packet(bytes: ByteArray, p: Int, pid: Int) {
            if (keep[pid]) {
                output.write(bytes, p, 188)
            } else if (pid == pcrPid && bytes[p + 3].toInt() and 32 != 0 &&
                (bytes[p + 4].toInt() and 255) in 7..183 && bytes[p + 5].toInt() and 16 != 0) {
                // A disc may carry the program clock on an elementary stream removed from the PMT.
                val clock = ByteArray(188) { 0xff.toByte() }
                bytes.copyInto(clock, 0, p, p + 12)
                clock[1] = (clock[1].toInt() and 31).toByte()
                clock[3] = (32 or (clock[3].toInt() and 15)).toByte()
                clock[4] = 183.toByte()
                clock[5] = 16
                output.write(clock)
            }
        }
    }

    data class Segment(val start: Long, val end: Long, val durationUs: Long) {
        fun audioBytes(prefix: ByteArray, pid: Int, streamType: Int = 0, completePesUntil: Long? = null,
                       read: (Long, Int) -> ByteArray): ByteArray =
            demuxAudio(prefix, pid, streamType, completePesUntil, null, read)

        internal fun demuxAudio(prefix: ByteArray, pid: Int, streamType: Int, completePesUntil: Long?,
                                video: VideoRendition?,
                                read: (Long, Int) -> ByteArray): ByteArray {
            val out = ByteArrayOutputStream()
            out.write(prefix)
            val core = if (streamType == 0x83) Ac3CoreWriter(out, pid) else null
            var lastCc = 0
            var remainingPes = 0
            var position = minOf(start, video?.range?.start ?: start)
            val mainEnd = maxOf(end, video?.range?.end ?: end)
            val limit = minOf(completePesUntil ?: end, end + (end - start))
            while (position < mainEnd || remainingPes > 0 && position < limit) {
                val boundary = if (position < mainEnd) mainEnd else limit
                // After the cut only a short PES continuation generally remains.
                val batch = if (position < mainEnd) IO_BYTES else 188 * 256
                val chunk = read(position, minOf(boundary - position, batch.toLong()).toInt())
                require(chunk.isNotEmpty() && chunk.size % 188 == 0)
                for (p in chunk.indices step 188) {
                    val packetPid = ((chunk[p + 1].toInt() and 31) shl 8) or (chunk[p + 2].toInt() and 255)
                    val offset = position + p
                    if (video != null && offset >= video.range.start && offset < video.range.end) video.packet(chunk, p, packetPid)
                    if (packetPid != pid || offset < start) continue
                    val pusi = chunk[p + 1].toInt() and 64 != 0
                    val payload = p + 4 + if (chunk[p + 3].toInt() and 32 != 0) 1 + (chunk[p + 4].toInt() and 255) else 0
                    if (chunk[p + 3].toInt() and 16 == 0 || payload >= p + 188) continue
                    // Each rendition owns the complete PES whose first packet falls inside its cut.
                    if (completePesUntil != null) {
                        if (pusi) {
                            if (offset >= end) { remainingPes = 0; continue }
                            if (payload + 6 > p + 188) throw IOException("Truncated BDAV audio PES header")
                            val size = ((chunk[payload + 4].toInt() and 255) shl 8) or (chunk[payload + 5].toInt() and 255)
                            remainingPes = if (size > 0) 6 + size else Int.MAX_VALUE
                        }
                        if (remainingPes <= 0 || offset >= limit) continue
                        remainingPes -= p + 188 - payload
                    }
                    if (core != null) {
                        if (pusi) core.startPes(parsePtsFromTsPacket(chunk, p))
                        core.payload.write(chunk, payload, p + 188 - payload)
                    } else {
                        if (pusi) {
                            val pts = parsePtsFromTsPacket(chunk, p)
                            if (pts >= 0) out.write(pcrPacket(pid, lastCc, pts))
                        }
                        lastCc = chunk[p + 3].toInt() and 15
                        out.write(chunk, p, 188)
                    }
                }
                position += chunk.size
            }
            core?.flushPes()
            return out.toByteArray()
        }

        fun size(prefix: ByteArray) = prefix.size + end - start
        fun read(prefix: ByteArray, offset: Long, length: Int, readTs: (Long, Int) -> ByteArray): ByteArray {
            require(offset >= 0 && length >= 0 && offset + length <= size(prefix))
            val result = ByteArray(length)
            val headerBytes = if (offset < prefix.size) minOf(length, prefix.size - offset.toInt()) else 0
            if (headerBytes > 0) prefix.copyInto(result, 0, offset.toInt(), offset.toInt() + headerBytes)
            if (headerBytes < length) readTs(start + maxOf(0, offset - prefix.size), length - headerBytes).copyInto(result, headerBytes)
            return result
        }
    }

    private class Ac3CoreWriter(private val out: OutputStream, private val pid: Int) {
        val payload = ByteArrayOutputStream()
        private var cc = 0
        private var pesPts = -1L

        fun startPes(pts: Long) {
            flushPes()
            pesPts = pts
        }

        fun flushPes() {
            val raw = payload.toByteArray()
            payload.reset()
            if (raw.size < 9) return
            if (raw[0] != 0.toByte() || raw[1] != 0.toByte() || raw[2] != 1.toByte()) return
            val headerLen = raw[8].toInt() and 255
            val payloadStart = 9 + headerLen
            if (payloadStart >= raw.size) return
            // Scan payload for AC-3 syncword (0x0B77) and emit only valid AC-3 frames
            val ac3Frames = ByteArrayOutputStream()
            var i = payloadStart
            while (i + 7 <= raw.size) {
                if (raw[i] == 0x0b.toByte() && raw[i + 1] == 0x77.toByte()) {
                    val bsid = (raw[i + 5].toInt() and 255) ushr 3
                    if (bsid <= 10) {
                        val slice = raw.copyOfRange(i, minOf(raw.size, i + 8))
                        val frameSize = Ac3Util.parseAc3SyncframeSize(slice)
                        if (frameSize > 0 && i + frameSize <= raw.size) {
                            ac3Frames.write(raw, i, frameSize)
                            i += frameSize
                            continue
                        }
                    }
                }
                i++
            }
            val ac3 = ac3Frames.toByteArray()
            if (ac3.isEmpty()) return
            val pts = if (pesPts >= 0L) pesPts else 0L
            val pesSize = ac3.size + 8
            val header = byteArrayOf(
                0, 0, 1, 0xbd.toByte(),
                (pesSize ushr 8).toByte(), pesSize.toByte(),
                0x80.toByte(), 0x80.toByte(), 5,
                (0x21 or ((pts ushr 29).toInt() and 0x0e)).toByte(),
                (pts ushr 22).toByte(),
                (((pts ushr 14) and 0xfe) or 1).toByte(),
                (pts ushr 7).toByte(),
                (((pts shl 1) and 0xfe) or 1).toByte()
            )
            val fullPes = header + ac3
            var pos = 0
            while (pos < fullPes.size) {
                val pkt = ByteArray(188) { 0xff.toByte() }
                pkt[0] = 0x47
                pkt[1] = ((pid ushr 8) or if (pos == 0) 0x40 else 0).toByte()
                pkt[2] = pid.toByte()
                val writePcr = pos == 0
                val count = minOf(fullPes.size - pos, if (writePcr) 176 else 184)
                val pad = 184 - count
                pkt[3] = ((if (pad > 0) 0x30 else 0x10) or (cc++ and 15)).toByte()
                if (pad > 0) pkt[4] = (pad - 1).toByte()
                if (pad > 1) pkt[5] = if (writePcr) 0x10 else 0
                if (writePcr) {
                    for (b in 0..3) pkt[6 + b] = (pts ushr (25 - b * 8)).toByte()
                    pkt[10] = (((pts and 1) shl 7) or 0x7e).toByte()
                    pkt[11] = 0
                }
                fullPes.copyInto(pkt, 188 - count, pos, pos + count)
                out.write(pkt)
                pos += count
            }
        }
    }

    fun master(sidecars: List<String> = emptyList()): ByteArray = buildString {
        append("#EXTM3U\n#EXT-X-VERSION:3\n")
        audio.forEachIndexed { i, track ->
            val language = track.language.takeIf { it.length == 3 && it.all { c -> c in 'a'..'z' } && it != "und" } ?: "und"
            val langName = bluRayLanguage(language)
            val codecLabel = when {
                transcodes(track.pid) -> "${track.codec} -> AC-3"
                track.type == 0x83 -> "TrueHD (AC-3 core)"
                else -> track.codec
            }
            val displayName = if (langName == "Unknown") {
                "Audio ${i + 1} • $codecLabel"
            } else {
                "$langName ($codecLabel, ${i + 1})"
            }
            val layout = track.layout.takeIf { it.isNotBlank() }?.let { " • $it" }.orEmpty()
            val auto = if (i != 0 && track.type in setOf(0x83, 0x85, 0x86)) "NO" else "YES"
            append("#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio\",NAME=\"$displayName$layout\",")
            append("LANGUAGE=\"$language\",DEFAULT=${if (i == 0) "YES" else "NO"},AUTOSELECT=$auto,URI=\"audio_${track.pid}.m3u8\"\n")
        }
        sidecars.forEachIndexed { i, sidecar ->
            val name = sidecar.filter { it >= ' ' && it != '"' && it != '\\' }
            append("#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\"subs\",NAME=\"${i + 1}. $name\",")
            append("DEFAULT=NO,AUTOSELECT=NO,URI=\"sub_$i.m3u8\"\n")
        }
        val peak = segments.maxOf { ((it.end - it.start) * 8.0e6 / it.durationUs).toLong() }.coerceAtLeast(1)
        append("#EXT-X-STREAM-INF:BANDWIDTH=$peak")
        if (audio.isNotEmpty()) append(",AUDIO=\"audio\"")
        if (sidecars.isNotEmpty()) append(",SUBTITLES=\"subs\"")
        if (videoCodec != null) {
            val codecs = audio.map { track -> when {
                transcodes(track.pid) || track.type in listOf(0x81, 0x83) -> "ac-3"
                track.type in listOf(0x84, 0xa1) -> "ec-3"
                else -> null
            } }
            if (codecs.all { it != null }) append(",CODECS=\"" + (listOf(videoCodec) + codecs.distinct()).joinToString(",") + "\"")
        }
        append("\nvideo.m3u8\n")
    }.toByteArray()

    fun subtitlePlaylist(index: Int): ByteArray {
        val duration = segments.sumOf { it.durationUs }
        return ("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n" +
            "#EXT-X-TARGETDURATION:${(duration + 999999) / 1000000}\n#EXTINF:${java.math.BigDecimal.valueOf(duration, 6)},\n" +
            "sub_$index.vtt\n#EXT-X-ENDLIST\n").toByteArray()
    }

    fun subtitleBytes(data: ByteArray, firstPts: Long): ByteArray {
        val utf16 = data.size >= 2 && ((data[0] == 0xff.toByte() && data[1] == 0xfe.toByte()) ||
            (data[0] == 0xfe.toByte() && data[1] == 0xff.toByte()))
        val text = data.toString(if (utf16) Charsets.UTF_16 else Charsets.UTF_8)
            .removePrefix("\uFEFF").replace("\r\n", "\n").replace('\r', '\n')
        val map = "X-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:$firstPts"
        if (text.startsWith("WEBVTT")) {
            return (if ("X-TIMESTAMP-MAP=" in text.substringBefore("\n\n")) text
                else text.substringBefore('\n') + "\n" + map + "\n" + text.substringAfter('\n', "")).toByteArray()
        }
        val times = Regex("""(\d{2}:\d{2}:\d{2}),(\d{3})""")
        return ("WEBVTT\n$map\n\n" + text.lineSequence().joinToString("\n") {
            if ("-->" in it) times.replace(it, "$1.$2") else it
        } + "\n").toByteArray()
    }

    fun playlist(audioPid: Int? = null): ByteArray = buildString {
        append("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n")
        append("#EXT-X-TARGETDURATION:${(segments.maxOf { it.durationUs } + 999999) / 1000000}\n")
        append("#EXT-X-MEDIA-SEQUENCE:0\n")
        segments.forEachIndexed { index, segment ->
            append("#EXTINF:${java.math.BigDecimal.valueOf(segment.durationUs, 6).toPlainString()},\n${if (audioPid == null) "" else "audio_${audioPid}_"}seg_$index.ts\n")
        }
        append("#EXT-X-ENDLIST\n")
    }.toByteArray(Charsets.UTF_8)

    companion object {
        const val IO_BYTES = 188 * 8192
        fun firstVideoPts(data: ByteArray, pid: Int): Long {
            for (p in 0 until data.size - 187 step 188) {
                if (data[p + 1].toInt() and 64 == 0 || (((data[p + 1].toInt() and 31) shl 8) or (data[p + 2].toInt() and 255)) != pid) continue
                val pts = parsePtsFromTsPacket(data, p)
                if (pts >= 0) return pts
            }
            return 0L
        }
        // Never expose HDMV LPCM (0x80) as an HLS EXT-X-MEDIA TS track: Media3 DefaultTsPayloadReaderFactory
        // cannot parse 0x80 in TS and would emit 0 tracks (crashing Just Player).
        private val HLS_SUPPORTED_AUDIO_TYPES = setOf(0x03, 0x04, 0x0f, 0x11, 0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0xa1, 0xa2)

        private fun parsePtsFromTsPacket(chunk: ByteArray, p: Int): Long {
            fun u(i: Int) = chunk[i].toInt() and 255
            if ((u(p + 3) and 0x10) == 0) return -1L
            val pes = p + 4 + if ((u(p + 3) and 0x20) != 0) 1 + u(p + 4) else 0
            if (pes + 14 > p + 188 || u(pes) != 0 || u(pes + 1) != 0 || u(pes + 2) != 1) return -1L
            if ((u(pes + 7) and 0x80) == 0 || u(pes + 8) < 5) return -1L
            val t = pes + 9
            return ((u(t).toLong() and 0x0e) shl 29) or
                (u(t + 1).toLong() shl 22) or
                ((u(t + 2).toLong() and 0xfe) shl 14) or
                (u(t + 3).toLong() shl 7) or
                (u(t + 4) ushr 1).toLong()
        }

        private fun pcrPacket(pid: Int, cc: Int, pcr90k: Long): ByteArray {
            val pkt = ByteArray(188) { 0xff.toByte() }
            pkt[0] = 0x47
            pkt[1] = ((pid ushr 8) and 0x1f).toByte()
            pkt[2] = pid.toByte()
            pkt[3] = (0x20 or (cc and 15)).toByte() // adaptation-only
            pkt[4] = 183.toByte()
            pkt[5] = 0x10 // PCR_flag
            for (b in 0..3) pkt[6 + b] = (pcr90k ushr (25 - b * 8)).toByte()
            pkt[10] = (((pcr90k and 1) shl 7) or 0x7e).toByte()
            pkt[11] = 0
            return pkt
        }

        fun create(profile: BluRayProfile?, size: Long, standalone: Boolean = false, convertDts: Boolean = false): BluRayHls? {
            if (profile == null || profile.durationUs <= 0 || size <= 0 || size % 188 != 0L) return null
            val supportedAudio = profile.streams.filter { it.audio && it.type in HLS_SUPPORTED_AUDIO_TYPES }.distinctBy { it.pid }
                .sortedBy { track ->
                    when {
                        track.type !in setOf(0x81, 0x84, 0xa1, 0x0f, 0x11) -> 2
                        (track.layout.substringBefore('.').toIntOrNull() ?: 0) > 2 -> 0
                        else -> 1
                    }
                }
            if (standalone && profile.points.isEmpty()) {
                val packets = size / 188
                val target = StandaloneBdav.HLS_TARGET_PACKETS.toLong()
                val count = Math.toIntExact(1 + (packets - 1) / target)
                val clock = profile.pcrIndex?.playlistClock(size) ?: { position: Long ->
                    (position.toDouble() / size * profile.durationUs).toLong()
                }
                val segments = (0 until count).map { i ->
                    val start = i * target * 188
                    val end = minOf(size, start + target * 188)
                    Segment(start, end, clock(end) - clock(start))
                }
                val videoCodec = when (profile.streams.firstOrNull { it.video && it.pid != 0x1015 }?.type) {
                    0x1b -> profile.avc?.codec
                    0x24 -> "hvc1"
                    2 -> "mp2v"
                    else -> null
                }
                return BluRayHls(segments, supportedAudio, convertDts, videoCodec)
            }
            if (profile.points.size < 2) return null
            val points = profile.points
            if (points.any { it.timeUs < 0 || it.timeUs >= profile.durationUs || it.position < 0 || it.position >= size || it.position % 188 != 0L } ||
                points.zipWithNext().any { (a, b) -> b.timeUs <= a.timeUs || b.position <= a.position }) return null
            val boundaries = arrayListOf(BluRayPoint(0, 0))
            val targetUs = if (standalone) 4_000_000L else 2_000_000L
            for (point in points) {
                if (point.timeUs - boundaries.last().timeUs >= targetUs && point.position > boundaries.last().position) boundaries.add(point)
            }
            boundaries.add(BluRayPoint(profile.durationUs, size))
            return BluRayHls(boundaries.zipWithNext { a, b -> Segment(a.position, b.position, b.timeUs - a.timeUs) }, supportedAudio, convertDts)
        }
    }
}

/** Keep the two renditions in one unlinked cache file. UHD video must not consume another
 * 200+ MiB of Java heap. An HTTP range reader can outlive eviction of its segment. */
internal class BluRayHlsFile private constructor(private val file: RandomAccessFile, private val audioStart: Long) {
    private var references = 1

    @Synchronized fun release() {
        if (--references == 0) file.close()
    }

    @Synchronized fun open(audio: Boolean): Rendition {
        val start = if (audio) audioStart else 0L
        val size = if (audio) file.length() - start else audioStart
        references++
        return Rendition(start, size)
    }

    inner class Rendition(private val offset: Long, val size: Long) : AutoCloseable {
        fun read(start: Long, length: Int): ByteArray {
            require(start >= 0 && length >= 0 && start <= size - length)
            // Cancelling a socket can interrupt its read task. Interruptible FileChannel reads
            // would also close the shared channel for other clients of the cached pair.
            return ByteArray(length).also { bytes ->
                synchronized(file) { file.seek(offset + start); file.readFully(bytes) }
            }
        }
        override fun close() = release()
    }

    companion object {
        fun build(directory: File?, write: (OutputStream) -> ByteArray): BluRayHlsFile {
            val path = File.createTempFile("bluray-hls-", ".ts", directory)
            val file = try { RandomAccessFile(path, "rw") } finally { path.delete() }
            try {
                val video = Channels.newOutputStream(file.channel).buffered(128 * 1024)
                val audio = write(video)
                video.flush()
                val cut = file.filePointer
                file.write(audio)
                return BluRayHlsFile(file, cut)
            } catch (error: Throwable) {
                file.close()
                throw error
            }
        }
    }
}

/** One shared demux per entry/segment, independent of the lifetime of either HTTP socket. */
internal class BluRaySegmentCache {
    private data class Key(val id: String, val index: Int)
    private class Flight {
        val owner = IsoReadSession(cancelOrphanedReads = true)
        val ready = CompletableFuture<Unit>()
        var readers = 0
    }
    private val cached = LinkedHashMap<Key, BluRayHlsFile>(8, 0.75f, true)
    private val flights = mutableMapOf<Key, Flight>()
    private var latest: Key? = null

    // All map operations and file-reference transfers run under the same lock.
    private fun flight(key: Key, executor: Executor, load: (Int, IsoReadSession) -> BluRayHlsFile): Flight {
        flights[key]?.takeUnless { it.owner.isCancelled }?.let { return it }
        val work = Flight()
        val lease = ArchiveProxyStreams.registry.register(key.id, false, work.owner::cancel)
        flights[key] = work
        try {
            executor.execute {
                try {
                    work.owner.checkActive()
                    val file = load(key.index, work.owner)
                    synchronized(this) {
                        if (work.owner.isCancelled || flights[key] !== work) {
                            file.release()
                            throw InterruptedIOException("HLS build cancelled")
                        }
                        cached[key] = file
                        if (cached.size > 8) cached.remove(cached.keys.first())?.release()
                        flights.remove(key)
                    }
                    work.ready.complete(Unit)
                } catch (error: Throwable) {
                    synchronized(this) { flights.remove(key, work) }
                    work.ready.completeExceptionally(error)
                } finally {
                    lease.close()
                    work.owner.cancel()
                }
            }
        } catch (error: Exception) {
            flights.remove(key, work)
            lease.close()
            throw error
        }
        return work
    }

    fun open(id: String, index: Int, last: Int, audio: Boolean, playback: Boolean, session: IsoReadSession,
             executor: Executor, load: (Int, IsoReadSession) -> BluRayHlsFile): BluRayHlsFile.Rendition {
        val key = Key(id, index)
        val next = Key(id, index + 1)
        synchronized(this) {
            session.checkActive()
            if (playback && latest != key) {
                latest = key
                for ((old, work) in flights.toMap()) {
                    if (old != key && old != next && work.readers == 0) {
                        flights.remove(old)
                        work.owner.cancel("HLS playback window moved")
                    }
                }
            }
        }
        while (true) {
            val work = synchronized(this) {
                session.checkActive()
                cached[key]?.let { file ->
                    if (playback && latest == key && index < last && next !in cached) flight(next, executor, load)
                    return file.open(audio)
                }
                flight(key, executor, load).also { it.readers++ }
            }
            try {
                while (true) {
                    session.checkActive()
                    try { work.ready.get(200, TimeUnit.MILLISECONDS); break } catch (_: TimeoutException) {}
                }
            } catch (error: ExecutionException) {
                throw (error.cause ?: error)
            } finally {
                synchronized(this) {
                    work.readers--
                    if (work.readers == 0 && !work.ready.isDone && flights.remove(key, work)) {
                        work.owner.cancel("Last HLS client closed")
                    }
                }
            }
        }
    }

    @Synchronized fun clear(id: String? = null) {
        if (id == null || latest?.id == id) latest = null
        for (key in cached.keys.filter { id == null || it.id == id }) cached.remove(key)?.release()
        for (key in flights.keys.filter { id == null || it.id == id }) flights.remove(key)?.owner?.cancel("HLS playback stopped")
    }
}

/** Collect complete PSI sections, including PMTs split over several packets, then packetize them. */
internal object BluRayPsi {
    private fun section(data: ByteArray, pid: Int, table: Int): ByteArray? {
        val collected = ByteArrayOutputStream()
        var expected = -1
        var continuity = -1
        for (p in 0 until data.size - 187 step 188) {
            fun u(i: Int) = data[i].toInt() and 255
            if (u(p) != 0x47 || ((u(p + 1) and 31) shl 8) + u(p + 2) != pid) continue
            if (u(p + 1) and 0x80 != 0 || u(p + 3) and 0xc0 != 0) { collected.reset(); continue }
            if (u(p + 3) and 0x10 == 0) continue
            var at = p + 4 + if (u(p + 3) and 0x20 != 0) 1 + u(p + 4) else 0
            if (at >= p + 188) continue
            val cc = u(p + 3) and 15
            if (u(p + 1) and 0x40 != 0) {
                at += 1 + u(at)
                collected.reset(); expected = -1
                if (at + 3 > p + 188 || u(at) != table) continue
                expected = 3 + ((u(at + 1) and 15) shl 8) + u(at + 2)
                if (expected !in 12..1024) { expected = -1; continue }
            } else if (collected.size() == 0 || cc != ((continuity + 1) and 15)) {
                collected.reset(); expected = -1
                continue
            }
            continuity = cc
            if (expected < 0) continue
            collected.write(data, at, minOf(p + 188 - at, expected - collected.size()))
            if (collected.size() == expected) {
                val result = collected.toByteArray()
                if (ExternalTsPmt.crc(result) == 0) return result
                collected.reset(); expected = -1
            }
        }
        return null
    }
    private fun packets(pid: Int, section: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        var offset = 0
        var cc = 0
        while (offset < section.size) {
            val packet = ByteArray(188) { 0xff.toByte() }
            packet[0] = 0x47
            packet[1] = ((pid ushr 8) or if (offset == 0) 0x40 else 0).toByte()
            packet[2] = pid.toByte()
            packet[3] = (0x30 or (cc++ and 15)).toByte()
            packet[4] = 1; packet[5] = if (offset == 0) 0x80.toByte() else 0
            var start = 6
            if (offset == 0) packet[start++] = 0
            val count = minOf(188 - start, section.size - offset)
            section.copyInto(packet, start, offset, offset + count)
            offset += count
            out.write(packet)
        }
        return out.toByteArray()
    }
    class Program(private val pat: ByteArray, private val pid: Int, val pmt: ByteArray) {
        val streams by lazy { elementaryStreams(pmt) }
        val pcrPid get() = ((pmt[8].toInt() and 31) shl 8) or (pmt[9].toInt() and 255)
        fun prefix(streams: List<BluRayStream>, audioPid: Int?, videoOnly: Boolean, ac3: Boolean = false): ByteArray {
            val external = ExternalTsPmt.rewrite(pmt, streams, audioPid, videoOnly = videoOnly, transcodeAc3 = ac3)
                ?: throw IOException("Invalid external PMT")
            return packets(0, pat) + packets(pid, external)
        }
    }
    fun program(data: ByteArray): Program? {
        val pat = section(data, 0, 0) ?: return null
        var at = 8
        while (at + 4 <= pat.size - 4) {
            val program = ((pat[at].toInt() and 255) shl 8) + (pat[at + 1].toInt() and 255)
            val pid = ((pat[at + 2].toInt() and 31) shl 8) + (pat[at + 3].toInt() and 255)
            if (program != 0) {
                val pmt = section(data, pid, 2) ?: return null
                return Program(pat, pid, pmt)
            }
            at += 4
        }
        return null
    }

    fun streams(data: ByteArray) = program(data)?.streams.orEmpty()

    private fun elementaryStreams(pmt: ByteArray): List<BluRayStream> {
        fun u(p: Int) = pmt[p].toInt() and 255
        val result = mutableListOf<BluRayStream>()
        var p = 12 + ((u(10) and 15) shl 8) + u(11)
        while (p + 5 <= pmt.size - 4) {
            val end = p + 5 + ((u(p + 3) and 15) shl 8) + u(p + 4)
            if (end > pmt.size - 4) break
            var language = ""
            var at = p + 5
            while (at + 2 <= end) {
                val length = u(at + 1)
                if (at + 2 + length > end) break
                if (u(at) == 10 && length >= 4) language = String(pmt, at + 2, 3, Charsets.US_ASCII)
                at += 2 + length
            }
            result.add(BluRayStream(((u(p + 1) and 31) shl 8) or u(p + 2), u(p), language = language))
            p = end
        }
        return result
    }

    fun prefix(data: ByteArray, streams: List<BluRayStream> = emptyList(), audioPid: Int? = null,
               videoOnly: Boolean = false): ByteArray? = program(data)?.prefix(streams, audioPid, videoOnly)
}

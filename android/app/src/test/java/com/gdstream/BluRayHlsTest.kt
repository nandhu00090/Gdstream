package com.gdstream

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class BluRayHlsTest {
    @Test fun clpiVodKeepsExactFractionalDurationAndPacketAlignedCoverageAbove4Gb() {
        val size = 188L * 300_000_000
        val points = (0..100).map { BluRayPoint(it * 1_000_000L, it * 2_000_000L * 188) }
        val profile = BluRayProfile(100_123_456, points, emptyList())
        val hls = BluRayHls.create(profile, size)!!
        val playlist = String(hls.playlist())
        assertTrue(playlist.startsWith("#EXTM3U\n"))
        assertTrue(playlist.contains("#EXT-X-PLAYLIST-TYPE:VOD"))
        assertTrue(playlist.contains("#EXT-X-TARGETDURATION:2\n"))
        assertTrue(playlist.endsWith("#EXT-X-ENDLIST\n"))
        assertEquals(100_123_456, hls.segments.sumOf { it.durationUs })
        assertEquals(size, hls.segments.sumOf { it.end - it.start })
        assertEquals(0, hls.segments.first().start)
        assertEquals(size, hls.segments.last().end)
        assertTrue(hls.segments.zipWithNext().all { (a, b) -> a.end == b.start })
        assertTrue(hls.segments.all { it.start % 188 == 0L && it.end % 188 == 0L })
        assertTrue(playlist.contains("#EXTINF:0.123456,"))
    }
    @Test fun seekDetectionUsesDistanceInBothDirectionsAcrossVariableSizeSegments() {
        val step = 16L * 1024 * 1024 / 188 * 188
        val offsets = listOf(0L, step, 2 * step, 3 * step, 8 * step)
        val points = offsets.mapIndexed { i, offset -> BluRayPoint(i * 2_000_000L, offset) }
        val hls = BluRayHls.create(BluRayProfile(10_000_000L, points, emptyList()), 9 * step)!!
        assertFalse(hls.videoSeek(3))
        assertFalse(hls.videoSeek(0))
        assertTrue(hls.videoSeek(4))
        assertTrue(hls.videoSeek(3))
    }

    @Test fun indexedPlaylistPrefersNativeSurroundAndServesTimedText() {
        val profile = BluRayProfile(4_000_000L, listOf(BluRayPoint(0, 0), BluRayPoint(2_000_000, 188)), emptyList(),
            listOf(BluRayStream(4352, 0x83), BluRayStream(4353, 0x81, language = "eng", layout = "5.1")))
        val hls = BluRayHls.create(profile, 376)!!
        val master = String(hls.master(listOf("English.srt")))
        assertTrue(master.lineSequence().first { "TYPE=AUDIO" in it }.contains("DEFAULT=YES,AUTOSELECT=YES,URI=\"audio_4353.m3u8"))
        assertTrue(master.lineSequence().single { "audio_4352.m3u8" in it }.contains("DEFAULT=NO"))
        assertTrue(master.contains("URI=\"sub_0.m3u8\""))
        assertTrue(String(hls.subtitlePlaylist(0)).contains("sub_0.vtt"))
        val srt = "1\r\n00:00:01,001 --> 00:00:02,002\r\nHello"
        val text = String(hls.subtitleBytes(srt.toByteArray(), 90000))
        assertTrue(text.contains("MPEGTS:90000\n\n"))
        assertTrue(text.contains("00:00:01.001 --> 00:00:02.002\nHello"))
    }

    @Test fun standaloneDtsUsesMatchingAc3PlaylistAndPmtAndOwnsCompletePesAtAByteCut() {
        val bytes = javaClass.getResourceAsStream("/bluray/hdmv.ts.bin")!!.readBytes()
        val program = BluRayPsi.program(bytes)!!
        val pid = 4353
        fun packetPid(data: ByteArray, p: Int) = ((data[p + 1].toInt() and 31) shl 8) or (data[p + 2].toInt() and 255)
        val profile = BluRayProfile(8_000_000, emptyList(), emptyList(), program.streams).apply {
            avc = StandaloneBdav.avcConfig(bytes, 0x1011)
        }
        val hls = BluRayHls.create(profile, bytes.size.toLong(), standalone = true, convertDts = true)!!
        assertTrue(String(hls.master()).contains("CODECS=\"avc1.42c00a,ac-3\""))
        assertTrue(String(hls.master()).contains("audio_4353.m3u8"))
        val prefix = hls.prefix(program, program.streams, pid)
        assertSame(prefix, hls.prefix(program, program.streams, pid))
        val ac3 = BluRayPsi.program(prefix)!!
        assertEquals(pid, ac3.pcrPid)
        assertEquals(listOf(pid to 0x81), ac3.streams.map { it.pid to it.type })
        val video = BluRayPsi.program(hls.prefix(program, program.streams, null))!!
        assertTrue(video.streams.any { it.video })
        assertFalse(video.streams.any { it.audio })

        // Force the cut into a DTS PES. Drop the synthesized adaptation-only PCRs when
        // comparing: the two inputs together must contain each source payload packet once.
        val cut = (bytes.indices step 188).first { packetPid(bytes, it) == pid && bytes[it+1].toInt() and 64 == 0 }.toLong()
        fun payload(data: ByteArray) = (data.indices step 188).filter {
            packetPid(data, it) == pid && data[it+3].toInt() and 16 != 0
        }.flatMap { data.copyOfRange(it, it+188).asList() }
        val input = listOf(0L to cut, cut to bytes.size.toLong()).flatMap { (start, end) ->
            val segment = BluRayHls.Segment(start, end, 1)
            payload(segment.audioBytes(byteArrayOf(), pid, 0x82, bytes.size.toLong()) { pos, n ->
                bytes.copyOfRange(pos.toInt(), pos.toInt() + n)
            })
        }
        assertEquals(payload(bytes), input)
        val passthrough = BluRayHls.create(profile, bytes.size.toLong(), standalone = true)!!
        assertFalse(passthrough.transcodes(pid))
        assertEquals(0x82, BluRayPsi.program(passthrough.prefix(program, program.streams, pid))!!.streams.single().type)
    }

    @Test fun videoAndDefaultAudioUseOneSequentialReadAndKeepTheAdvertisedPids() {
        val bytes = javaClass.getResourceAsStream("/bluray/hdmv.ts.bin")!!.readBytes()
        val program = BluRayPsi.program(bytes)!!
        val hls = BluRayHls.create(BluRayProfile(1_000_000, emptyList(), emptyList(), program.streams),
            bytes.size.toLong(), standalone = true)!!
        val video = ByteArrayOutputStream()
        var cursor = 0L
        val audio = hls.demux(0, program, program.streams, null, bytes.size.toLong(), video, { pos, length ->
            assertEquals(cursor, pos)
            cursor += length
            bytes.copyOfRange(pos.toInt(), pos.toInt() + length)
        }) { _, _, _ -> error("unexpected transcode") }
        assertEquals(bytes.size.toLong(), cursor)
        val defaultPid = hls.audio.first().pid
        val expected = hls.segments.first().audioBytes(hls.prefix(program, program.streams, defaultPid),
            defaultPid, completePesUntil = cursor) { pos, length -> bytes.copyOfRange(pos.toInt(), pos.toInt() + length) }
        assertArrayEquals(expected, audio)
        val ts = video.toByteArray()
        assertTrue(BluRayPsi.streams(ts).any { it.video })
        assertFalse(BluRayPsi.streams(ts).any { it.audio })
        fun packets(data: ByteArray, pid: Int) = (data.indices step 188).filter {
            ((data[it + 1].toInt() and 31) shl 8) + (data[it + 2].toInt() and 255) == pid
        }.flatMap { data.copyOfRange(it, it + 188).asList() }
        assertEquals(packets(bytes, 0x1011), packets(ts, 0x1011))
        assertTrue(packets(ts, defaultPid).isEmpty())
    }

    @Test fun audioFirstRequestSharesVideoBuildAndNextPairSurvivesASeekOrLruEvictionWhileOpen() {
        val cache = BluRaySegmentCache()
        val workers = Executors.newCachedThreadPool()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val warmed = CountDownLatch(1)
        val loads = java.util.concurrent.ConcurrentLinkedQueue<Int>()
        fun open(n: Int, audio: Boolean, play: Boolean = false) =
            cache.open("disc", n, 100, audio, play, IsoReadSession(), workers) { index, _ ->
                loads.add(index)
                if (index == 60) {
                    entered.countDown()
                    check(release.await(5, TimeUnit.SECONDS))
                }
                if (index == 61) warmed.countDown()
                BluRayHlsFile.build(null) { video -> video.write(index); byteArrayOf((index + 1).toByte()) }
            }
        ArchiveProxyStreams.registry.resume()
        try {
            val audio = workers.submit<BluRayHlsFile.Rendition> { open(60, true, true) }
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            val video = workers.submit<BluRayHlsFile.Rendition> { open(60, false, true) }
            release.countDown()
            audio.get(5, TimeUnit.SECONDS).use { assertArrayEquals(byteArrayOf(61), it.read(0, 1)) }
            assertTrue(warmed.await(5, TimeUnit.SECONDS))
            video.get(5, TimeUnit.SECONDS).use { held ->
                for (n in 61..68) open(n, false).use { assertEquals(n.toByte(), it.read(0, 1).single()) }
                assertEquals((60..68).toList(), loads.toList())
                open(60, true).close()
                assertEquals(2, loads.count { it == 60 })
                assertEquals(60.toByte(), held.read(0, 1).single())
            }
        } finally { release.countDown(); cache.clear(); workers.shutdownNow() }
    }

    @Test fun absentOrInvalidClpiRequiresRawTsFallback() {
        assertNull(BluRayHls.create(null, 18800))
        for (points in listOf(emptyList(), listOf(BluRayPoint(0, 0)), listOf(BluRayPoint(0, 0), BluRayPoint(2, 189)),
            listOf(BluRayPoint(0, 0), BluRayPoint(0, 188)), listOf(BluRayPoint(0, 0), BluRayPoint(10, 188)))) {
            assertNull(BluRayHls.create(BluRayProfile(10, points, emptyList()), 18800))
        }
    }
    @Test fun everySegmentAndByteRangeStartsWithValidExternalPsiAndKeepsExactPayload() {
        val bytes = javaClass.getResourceAsStream("/bluray/hdmv.ts.bin")!!.readBytes()
        val prefix = BluRayPsi.prefix(bytes)!!
        assertEquals(0, prefix.size % 188)
        assertEquals(0x47, prefix[0].toInt())
        // Reparse the generated prefix, including adaptation fields and rewritten PMT CRC.
        assertArrayEquals(prefix, BluRayPsi.prefix(prefix))
        val hls = BluRayHls.create(BluRayProfile(30_250_000, listOf(BluRayPoint(0, 0),
            BluRayPoint(9_000_000, 188 * 100L), BluRayPoint(18_000_000, 188 * 200L), BluRayPoint(27_000_000, 188 * 300L)), emptyList()), bytes.size.toLong())!!
        val executor = Executors.newCachedThreadPool()
        try {
            for (segment in hls.segments) {
                val expected = prefix + bytes.copyOfRange(segment.start.toInt(), segment.end.toInt())
                for (range in listOf<String?>(null, "bytes=180-401", "bytes=-190")) {
                    val out = ByteArrayOutputStream()
                    IsoVirtualFile(listOf(0L to segment.size(prefix)), false).serve("GET", range, "video/MP2T", out, executor) { start, count ->
                        segment.read(prefix, start, count) { from, length -> bytes.copyOfRange(from.toInt(), from.toInt() + length) }
                    }
                    val response = out.toByteArray()
                    val split = response.toString(Charsets.ISO_8859_1).indexOf("\r\n\r\n") + 4
                    val requested = HttpByteRange.parse(range, expected.size.toLong())
                    assertArrayEquals(expected.copyOfRange(requested.start.toInt(), requested.end.toInt() + 1), response.copyOfRange(split, response.size))
                }
            }
        } finally { executor.shutdownNow() }
        assertEquals("id", ArchiveProxyStreams.streamId("http://127.0.0.1:99/hls/id/index.m3u8"))
    }
}

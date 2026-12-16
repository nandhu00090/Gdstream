package com.gdstream

import org.junit.Assert.*
import org.junit.Test

class DvdProxyTest {
    @Test fun playlistRemainsContinuousInsideACellAndOmitsSubtitleRenditions() {
        val playlist = String(DvdProxy.playlist(listOf(DvdProxy.Segment(0, 2048, 4000000),
            DvdProxy.Segment(2048, 4096, 4000000), DvdProxy.Segment(4096, 6144, 4000000, true))))
        assertTrue(playlist.contains("#EXT-X-VERSION:3\n#EXT-X-MEDIA-SEQUENCE:0\n"))
        assertEquals(1, playlist.lines().count { it == "#EXT-X-DISCONTINUITY" })
        assertFalse(playlist.contains("SUBTITLES"))
    }

    @Test fun audioAndCodecConfigurationAloneCannotProduceASegment() {
        val mux = DvdTsMux()
        mux.audio(0, ByteArray(100))
        mux.video(0, byteArrayOf(0, 0, 1, 0x67, 66), true)
        assertEquals(0, mux.frames)
        assertThrows(java.io.IOException::class.java) { mux.finish(0, 3600) }
    }

    @Test fun avcConfigurationRecordAndLengthPrefixedSlicesBecomeAnnexB() {
        val mux = DvdTsMux()
        // Two-byte lengths on samples, separate SPS and PPS in avcC.
        mux.video(0, byteArrayOf(1, 66, 0, 30, -3, -31, 0, 2, 0x67, 66, 1, 0, 2, 0x68, 1), true)
        mux.video(90_000, byteArrayOf(0, 2, 0x65, 42))
        val bytes = mux.finish(90_000, 93_600)
        val expected = listOf(9, 0xf0, 0x67, 66, 0x68, 1, 0x65, 42).chunked(2)
            .flatMap { listOf(0, 0, 0, 1) + it }.map(Int::toByte).toByteArray()
        assertArrayEquals(expected, bytes.takeLast(expected.size).toByteArray())
        assertEquals(1, mux.frames)
    }

    private fun timestamps(ts: ByteArray, pid: Int): List<Long> = (ts.indices step 188).mapNotNull { p ->
        fun u(i: Int) = ts[p + i].toLong() and 255
        if ((u(1) and 0x40) == 0L || (u(1) and 31) * 256 + u(2) != pid.toLong()) return@mapNotNull null
        val pes = 4 + if (u(3) and 32 != 0L) 1 + u(4).toInt() else 0
        val t = pes + 9
        val pts = ((u(t) and 14) shl 29) or (u(t + 1) shl 22) or ((u(t + 2) and 254) shl 14) or
            (u(t + 3) shl 7) or (u(t + 4) shr 1)
        if (pid == 0x0102) {
            val pcr = (u(6) shl 25) or (u(7) shl 17) or (u(8) shl 9) or (u(9) shl 1) or (u(10) shr 7)
            assertEquals(pts, pcr)
        }
        pts
    }

    private val config = byteArrayOf(0, 0, 1, 0x67, 66, 0, 0, 1, 0x68, 1)
    private fun picture(idr: Boolean) = byteArrayOf(0, 0, 1, if (idr) 0x65 else 0x41, 42)

    @Test fun silentOpeningCellsKeepOneAc3TrackAndHandOffToCopiedFramesOnTheSameClock() {
        val mux = DvdTsMux("tam", 6)
        val sourceFrame = javaClass.getResourceAsStream("/bluray/silent.ac3.bin")!!.use {
            it.readBytes().copyOfRange(0, 768) // One source AC-3 syncframe
        }
        var start = 115_000_000L
        var audio = start
        repeat(5) { seg ->
            mux.beginSegment()
            if (seg == 0) mux.video(0, config, true)
            val pictures = if (seg == 4) 1 else 3
            val duration = pictures * 3600L
            repeat(pictures) { mux.video(start + it * 3600, picture(it == 0)) }
            if (seg == 4) mux.audio(115_686_798 * 1000L / 90, sourceFrame)
            val ts = mux.finish(start, start + duration)
            val streams = BluRayPsi.streams(ts)
            assertEquals(listOf(0x1b to 0x0102, 0x81 to 0x0101), streams.map { it.type to it.pid })
            assertEquals("tam", streams.last().language)
            val expected = if (seg == 4) listOf(audio) else
                generateSequence(audio) { it + 2880 }.takeWhile { it < start + duration }.toList()
            assertEquals(expected, timestamps(ts, 0x0101))
            assertEquals(List(pictures) { start + it * 3600 }, timestamps(ts, 0x0102))
            if (seg == 4) assertArrayEquals(sourceFrame, audioPayload(ts).drop(14).toByteArray())
            audio += expected.size * 2880
            start += duration
        }
    }

    @Test fun mynaaPesOverlapsAndGapCannotMoveEitherWarmOutputClock() {
        val mux = DvdTsMux()
        val source = listOf(90_000L..648_558, 461_657L..1_047_242, 860_244L..1_198_081, 1_257_940L..1_595_778)
        var nextVideo = source.first().first
        var nextAudio = nextVideo
        var lastCc = -1
        source.forEachIndexed { index, raw ->
            // Reopening an encoder for EOS fallback must also retain the mux timeline.
            val newEncoder = index == 0 || index == 2
            mux.beginSegment(newEncoder)
            if (newEncoder) mux.video(0, config, true)
            val frames = listOf(155, 163, 94, 94)[index]
            val audioFrames = listOf(194, 204, 117, 118)[index]
            repeat(frames) { mux.video(raw.first + it * 3600, picture(it == 0)) }
            repeat(audioFrames) { mux.audio((raw.first - 900 + it * 2880) * 1000 / 90, byteArrayOf(11, 119)) }
            val ts = mux.finish(raw.first, raw.first + frames * 3600, raw.last - raw.first)
            assertEquals((0 until frames).map { nextVideo + it * 3600 }, timestamps(ts, 0x0102))
            assertEquals((0 until audioFrames).map { nextAudio + it * 2880 }, timestamps(ts, 0x0101))
            for (p in ts.indices step 188) if (ts[p + 2] == 2.toByte()) {
                assertEquals((++lastCc) and 15, ts[p + 3].toInt() and 15)
            }
            nextVideo += frames * 3600
            nextAudio += audioFrames * 2880
            assertEquals(nextVideo, mux.timing!!.nextVideo)
            assertEquals(nextAudio, mux.timing!!.nextAudio)
        }
    }

    @Test fun coldSeekUsesFirstVideoPesAndUnwrapsAudioAcrossThe33BitBoundary() {
        val vob = javaClass.getResourceAsStream("/dvd/interlaced.vob.bin")!!.readBytes()
        assertEquals(48_600L, DvdProxy.sourceTiming(vob, -1).basePts)
        val mux = DvdTsMux()
        val wrap = 1L shl 33
        mux.video(0, config, true)
        mux.video(16, picture(true))
        mux.audio((wrap - 16) * 1000 / 90, byteArrayOf(11, 119))
        var ts = mux.finish(16, 3616)
        assertEquals(listOf(16L), timestamps(ts, 0x0102))
        assertEquals(listOf(16L), timestamps(ts, 0x0101))
        mux.beginSegment()
        mux.video(3616, picture(true))
        mux.audio(100_000, byteArrayOf(11, 119))
        ts = mux.finish(90_000, 7216)
        assertEquals(listOf(3616L), timestamps(ts, 0x0102))
        assertEquals(listOf(2896L), timestamps(ts, 0x0101))
    }

    @Test fun coldSeekDropsCompleteAudioPrerollBeforeTheFirstIdr() {
        val mux = DvdTsMux("eng", 2)
        val start = 300_000L
        mux.video(0, config, true)
        mux.video(start, picture(true))
        val early = byteArrayOf(1, 2, 3)
        repeat(64) { mux.audio((start - (64 - it) * 2880 - 900) * 100 / 9, early) }
        val frame = byteArrayOf(11, 119)
        mux.audio((start - 900) * 100 / 9, frame)
        val ts = mux.finish(start, start + 3600)
        assertEquals(listOf(start), timestamps(ts, 0x101))
        assertEquals(mux.timing!!.firstVideo, mux.timing!!.firstAudio)
        assertArrayEquals(frame, audioPayload(ts).drop(14).toByteArray())
    }

    @Test fun videoOverrunningTwoSequentialAudioWindowsIsScaledBeforeWritingPesAndPcr() {
        val mux = DvdTsMux()
        mux.video(0, config, true)
        for (segment in 0..1) {
            val start = 90_000L + segment * 360_000
            mux.beginSegment()
            repeat(125) { mux.audio((start + it * 2880) * 1000 / 90, byteArrayOf(11, 119)) }
            val count = if (segment == 0) 240 else 225
            val native = start + 1_080_000
            repeat(count) { mux.video(native + it * 3600, picture(it == 0)) }
            val ts = mux.finish(start, native + count * 3600L)
            assertEquals((0 until count).map { start + 360_000L * it / count }, timestamps(ts, 0x0102))
        }
    }

    @Test fun finalRepeatFieldDeterminesTheNextVideoPtsEvenWithoutAudio() {
        val mux = DvdTsMux()
        mux.video(0, config, true)
        mux.video(1000, picture(true))
        mux.video(4600, picture(false))
        val videoOnly = mux.finish(1000, 10_000)
        assertEquals(listOf(0x1b), BluRayPsi.streams(videoOnly).map { it.type })
        mux.beginSegment()
        mux.video(10_000, picture(true))
        assertEquals(listOf(10_000L), timestamps(mux.finish(500_000, 13_600), 0x0102))
    }

    private fun encoded(value: Int) = DvdProxy.Encoded(byteArrayOf(value.toByte()), DvdSubtitleWindow(0, 1, emptyList()), 0)

    @Test fun speculativeSuccessIsReusedAndFailureIsRetriedOnDemand() {
        val cache = DvdSegmentCache()
        val session = IsoReadSession()
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val prefetched = encoded(1)
        fun load(index: Int, owner: IsoReadSession, sequence: Long): () -> DvdProxy.Encoded = {
            assertTrue(sequence > 0)
            if (index == 1) {
                entered.countDown()
                assertTrue(release.await(2, java.util.concurrent.TimeUnit.SECONDS))
            }
            owner.checkActive()
            if (index == 1) prefetched else encoded(0)
        }
        cache.segment("dvd", 0, 2, session, true, load = ::load)
        assertTrue(entered.await(2, java.util.concurrent.TimeUnit.SECONDS))
        // The in-flight next segment must never hold the completed-cache lock.
        assertArrayEquals(byteArrayOf(0), cache.segment("dvd", 0, 2, session, false, load = ::load).bytes)
        release.countDown()
        val attempted = java.util.concurrent.CountDownLatch(1)
        assertSame(prefetched, cache.segment("dvd", 1, 2, session, true) { _, _, _ ->
            attempted.countDown()
            throw java.io.IOException("transient")
        })
        assertTrue(attempted.await(2, java.util.concurrent.TimeUnit.SECONDS))
        assertArrayEquals(byteArrayOf(2), cache.segment("dvd", 2, 2, session, false) { _, _, _ -> { encoded(2) } }.bytes)
    }

    @Test fun lateHlsRenditionsReuseTheSameClockAndEncodeOnce() {
        val cache = DvdSegmentCache()
        val session = IsoReadSession()
        val calls = mutableListOf<Pair<Int, Long>>()
        fun request(index: Int, pid: Int? = null) = cache.segment("disc", index, 20, session, false, true, pid) { i, _, sequence ->
            { calls.add(i to sequence); encoded(i) }
        }
        val first = request(0, 0x101)
        assertSame(first, request(0))
        val second = request(1)
        request(2)
        assertSame(first, request(0, 0x120))
        assertSame(second, request(1, 0x101))
        assertSame(second, request(1, 0x120))
        assertEquals(listOf(0, 1, 2), calls.map { it.first })
        assertEquals(1, calls.map { it.second }.distinct().size)
        assertNotSame(first, request(0)) // explicit video seek
        assertNotEquals(calls.first().second, calls.last().second)
    }

    @Test fun aSeekToACachedSegmentStartsANewTimeline() {
        val cache = DvdSegmentCache()
        val session = IsoReadSession()
        fun request(index: Int) = cache.segment("dvd", index, 20, session, false) { _, _, sequence ->
            { encoded(sequence.toInt()) }
        }
        val first = request(5)
        assertArrayEquals(first.bytes, request(6).bytes)
        val back = request(5)
        assertFalse(first.bytes.contentEquals(back.bytes))
        assertSame(back, request(5))
        assertArrayEquals(back.bytes, request(6).bytes)
    }

    @Test fun segmentOpensWithValidPatAndPmtAndKeepsAc3Bytes() {
        val mux = DvdTsMux()
        val audio = ByteArray(1024) { it.toByte() }
        mux.audio(1_200_000, audio)
        mux.video(0, byteArrayOf(0, 0, 1, 0x67, 66), true)
        mux.video(0, byteArrayOf(0, 0, 1, 0x68, 1), true)
        mux.video(108_900, byteArrayOf(0, 0, 0, 1, 0x65, 1))
        val bytes = mux.finish(108_900, 112_500)
        assertEquals(0, bytes.size % 188)
        val streams = BluRayPsi.streams(bytes)
        assertEquals(listOf(0x1b, 0x81), streams.map { it.type })
        assertArrayEquals(audio, audioPayload(bytes).copyOfRange(14, 14 + audio.size))
    }

    private fun audioPayload(bytes: ByteArray): ByteArray {
        val payload = java.io.ByteArrayOutputStream()
        for (p in bytes.indices step 188) {
            assertEquals(0x47, bytes[p].toInt())
            if (((bytes[p+1].toInt() and 31) shl 8) + (bytes[p+2].toInt() and 255) != 0x0101) continue
            val at = p + 4 + if (bytes[p+3].toInt() and 32 != 0) 1 + (bytes[p+4].toInt() and 255) else 0
            payload.write(bytes, at, p + 188 - at)
        }
        return payload.toByteArray()
    }
}

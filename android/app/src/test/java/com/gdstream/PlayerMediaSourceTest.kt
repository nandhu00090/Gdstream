package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.PlaybackParameters
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.MediaSource
import android.os.Looper
import androidx.media3.extractor.DefaultExtractorInput
import androidx.media3.extractor.DiscardingTrackOutput
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import androidx.media3.extractor.mkv.MatroskaExtractor
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mockito.*
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class PlayerMediaSourceTest {
    @Test fun externalAudioFollowsPrimaryClockWithoutReloadingVideo() {
        val primary = mock(ExoPlayer::class.java)
        val secondary = mock(ExoPlayer::class.java)
        val source = mock(MediaSource::class.java)
        val looper = Looper.getMainLooper()
        `when`(primary.applicationLooper).thenReturn(looper)
        `when`(primary.playWhenReady).thenReturn(true)
        `when`(primary.playbackState).thenReturn(Player.STATE_READY)
        `when`(primary.currentPosition).thenReturn(8500L)
        `when`(primary.playbackParameters).thenReturn(PlaybackParameters(1.5f))
        `when`(secondary.duration).thenReturn(C.TIME_UNSET)
        val session = PlayerExternalAudio(primary, { secondary }, { source }, {}, { fail(it) })
        try {
            session.select("external", """{"uri":"content://picker/file","syncMs":250,"volume":0.6}""")
            verify(secondary).setMediaSource(source)
            verify(secondary).seekTo(8750L)
            verify(secondary).playbackParameters = PlaybackParameters(1.5f)
            verify(secondary).playWhenReady = true
            verify(primary).volume = 0f
            `when`(secondary.isPlaying).thenReturn(true)
            `when`(secondary.currentPosition).thenReturn(8704L) // 46 ms of clock jitter
            fun ticks(count: Int) = shadowOf(looper).idleFor(500L * count, java.util.concurrent.TimeUnit.MILLISECONDS)
            ticks(12)
            verify(secondary, times(1)).seekTo(8750L)
            // A consistent 150 ms lag trims speed just once without flushing the audio decoder.
            `when`(secondary.currentPosition).thenReturn(8600L)
            ticks(4)
            session.onPlaybackStateChanged(Player.STATE_READY)
            verify(secondary, times(1)).playbackParameters = PlaybackParameters(1.5f * 1.03f)
            verify(secondary, times(1)).seekTo(8750L)
            `when`(secondary.currentPosition).thenReturn(8740L)
            ticks(1)
            verify(secondary, times(2)).playbackParameters = PlaybackParameters(1.5f)
            // Only a sustained, large discrepancy warrants a hard correction.
            `when`(secondary.currentPosition).thenReturn(7750L)
            `when`(secondary.isPlaying).thenReturn(false)
            ticks(4) // A buffering clock must not trigger a seek.
            `when`(secondary.isPlaying).thenReturn(true)
            ticks(2)
            verify(secondary, times(1)).seekTo(8750L)
            ticks(4)
            verify(secondary, times(2)).seekTo(8750L)
            session.select("external", """{"uri":"content://picker/file","syncMs":-500,"volume":0.6}""")
            verify(secondary).seekTo(8000L)
            `when`(primary.currentPosition).thenReturn(100L)
            session.onPositionDiscontinuity(mock(Player.PositionInfo::class.java), mock(Player.PositionInfo::class.java),
                Player.DISCONTINUITY_REASON_SEEK)
            verify(secondary).seekTo(0L)
            `when`(secondary.playWhenReady).thenReturn(true)
            `when`(primary.playWhenReady).thenReturn(false)
            session.onPlayWhenReadyChanged(false, Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
            verify(secondary).playWhenReady = false
            assertFalse(session.select("index", "0"))
            verify(primary).volume = 1f
            verify(primary, never()).prepare()
            verify(primary, never()).seekTo(anyLong())
            verify(secondary).release()
        } finally { session.close() }
    }

    @Test fun rawDolbyIndexesFrameBoundariesAndSeeksWithSourceTimestamps() {
        val frame = javaClass.getResourceAsStream("/dvd/silence-2.ac3")!!.use { it.readBytes() }
        val bytes = ByteArray(frame.size * 256) { frame[it % frame.size] }
        val extractor = IndexedDolbyAudio(androidx.media3.extractor.ts.Ac3Extractor())
        lateinit var map: SeekMap
        val times = mutableListOf<Long>()
        extractor.init(object : ExtractorOutput {
            override fun seekMap(seekMap: SeekMap) { map = seekMap }
            override fun endTracks() {}
            override fun track(id: Int, type: Int) = object : TrackOutput by DiscardingTrackOutput() {
                override fun sampleMetadata(timeUs: Long, flags: Int, size: Int, offset: Int, cryptoData: TrackOutput.CryptoData?) {
                    times.add(timeUs)
                }
            }
        })
        fun read(from: Long) {
            val stream = bytes.inputStream(from.toInt(), bytes.size - from.toInt())
            val input = DefaultExtractorInput(stream::read, from, bytes.size.toLong())
            while (extractor.read(input, PositionHolder()) != Extractor.RESULT_END_OF_INPUT) {}
        }
        extractor.seek(0, 2_100_000)
        read(0)
        assertTrue(times.first() in 2_000_000L..2_100_000L)
        val point = map.getSeekPoints(1_024_000).first
        assertEquals(1_024_000L, point.timeUs)
        assertEquals(32L * frame.size, point.position)
        times.clear()
        extractor.seek(point.position, point.timeUs)
        read(point.position)
        assertEquals(point.timeUs, times.first())
    }

    @Test fun hdrCapabilityRequiresMatchingPanelAndDecoderSupport() {
        val dv = android.view.Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION
        val hdr = android.view.Display.HdrCapabilities.HDR_TYPE_HDR10
        val plus = android.view.Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS
        val caps = DeviceHdrCapabilities(setOf(hdr, dv), mapOf("hevc" to setOf(hdr, plus)))
        assertFalse(caps.dv)
        assertTrue(caps.hdr10)
        assertFalse(caps.hdr10Plus)
        assertFalse(caps.hlg)
        val hyperOs = DeviceHdrCapabilities(setOf(dv), mapOf("dolby" to setOf(dv)))
        assertTrue(hyperOs.dv)
        assertTrue(hyperOs.hdr10)
        assertFalse(hyperOs.hdr10Plus)
        assertFalse(hyperOs.hlg)
        val qti = mapOf("c2.qti.hevc.decoder" to setOf(hdr))
        assertTrue(DeviceHdrCapabilities(setOf(dv), qti).hdr10)
        assertFalse(DeviceHdrCapabilities(emptySet(), qti).hdr10)
    }

    // A Matroska TrackEntry with a minimal hvcC and a Dolby Vision configuration record.
    private fun trackEntry(compatibility: Int): ByteArray {
        fun element(id: Int, data: ByteArray): ByteArray {
            val bytes = (3 downTo 0).map { (id ushr (8 * it)).toByte() }.dropWhile { it == 0.toByte() }
            require(data.size < 127)
            return bytes.toByteArray() + (128 or data.size).toByte() + data
        }
        val mapping = element(0x41E4, element(0x41E7, "dvvC".toByteArray()) +
            element(0x41ED, byteArrayOf(1, 0, 16, 53, (compatibility shl 4).toByte())))
        val entry = element(0xD7, byteArrayOf(1)) + element(0x83, byteArrayOf(1)) +
            element(0x86, "V_MPEGH/ISO/HEVC".toByteArray()) + element(0x63A2, ByteArray(23)) + mapping
        return element(0x18538067, element(0x1654AE6B, element(0xAE, entry)))
    }

    @Test fun hybridMkvExposesHevcPqInHdrModeAndOriginalDolbyVisionInDvMode() {
        fun extract(hdr: Boolean, compatibility: Int): Format {
            val factory = HybridMatroskaExtractors(hdr) {}
            val extractor = factory.createExtractors().filterIsInstance<MatroskaExtractor>().single()
            lateinit var delivered: Format
            extractor.init(object : ExtractorOutput {
                override fun track(id: Int, type: Int) = object : TrackOutput by DiscardingTrackOutput() {
                    override fun format(format: Format) { delivered = format }
                }
                override fun endTracks() {}
                override fun seekMap(seekMap: SeekMap) {}
            })
            val bytes = trackEntry(compatibility)
            val input = DefaultExtractorInput(bytes.inputStream()::read, 0, bytes.size.toLong())
            while (extractor.read(input, PositionHolder()) != Extractor.RESULT_END_OF_INPUT) {}
            extractor.release()
            return delivered
        }
        val hdr = extract(true, 1)
        assertEquals(MimeTypes.VIDEO_H265, hdr.sampleMimeType)
        assertEquals(C.COLOR_TRANSFER_ST2084, hdr.colorInfo?.colorTransfer)
        assertEquals("dvhe.08.06", extract(false, 1).codecs)
        assertEquals(MimeTypes.VIDEO_DOLBY_VISION, extract(true, 4).sampleMimeType)
    }
}

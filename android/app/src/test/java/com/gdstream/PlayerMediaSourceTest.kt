package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.TrackGroup
import androidx.media3.common.TrackSelectionParameters
import androidx.media3.common.Tracks
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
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
import org.mockito.Answers
import org.mockito.Mockito.*
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class PlayerMediaSourceTest {
    @Test fun selectingSafAudioAfterOffEnablesOnlyTheMergedChildAtTheCurrentPosition() {
        val context = RuntimeEnvironment.getApplication()
        val primary = mock(MediaSource::class.java)
        var params = TrackSelectionParameters.Builder(context).setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, true).build()
        var wasPlaying = false
        val player = mock(ExoPlayer::class.java) { call ->
            when (call.method.name) {
                "getPlayWhenReady" -> wasPlaying
                "getCurrentTracks" -> Tracks.EMPTY
                "getCurrentPosition" -> 8750L
                "getTrackSelectionParameters" -> params
                "setTrackSelectionParameters" -> { params = call.getArgument(0); null }
                else -> Answers.RETURNS_DEFAULTS.answer(call)
            }
        }
        val sync = ExternalAudioSyncProcessor()
        val failed = mutableListOf<String>()
        val session = PlayerExternalAudio(context, player, primary, sync, failed::add)
        try {
            assertSame(primary, session.initial("disabled", null))
            assertTrue(session.select("external", """{"uri":"content://picker/sound","syncMs":250}"""))
            verify(player).setMediaSource(isA(MergingMediaSource::class.java), eq(false))
            verify(player).seekTo(8750L)
            verify(player).playWhenReady = false
            assertEquals(250L, sync.syncMs)
            session.select("external", """{"uri":"content://picker/sound","syncMs":-250}""")
            verify(player, times(1)).prepare()
            assertEquals(-250L, sync.syncMs)
            assertFalse(C.TRACK_TYPE_AUDIO in params.disabledTrackTypes)
            fun audio(id: String) = Tracks.Group(TrackGroup(id, Format.Builder().setSampleMimeType(MimeTypes.AUDIO_AAC).build()),
                false, intArrayOf(C.FORMAT_HANDLED), booleanArrayOf(false))
            val embedded = audio("0:audio")
            val external = audio("1:audio")
            session.onTracksChanged(Tracks(listOf(embedded, external)))
            assertEquals(external.mediaTrackGroup, params.overrides.values.single().mediaTrackGroup)
            wasPlaying = true
            session.select("index", "0")
            verify(player).setMediaSource(primary, false)
            verify(player).playWhenReady = true
            verify(player, times(2)).seekTo(8750L)
            assertFalse(sync.external)
            session.select("external", """{"uri":"content://picker/sound","syncMs":0}""")
            val error = androidx.media3.exoplayer.ExoPlaybackException.createForUnexpected(
                IllegalStateException("Children enabled at different positions."), androidx.media3.common.PlaybackException.ERROR_CODE_FAILED_RUNTIME_CHECK)
            assertTrue(session.recover(error))
            assertFalse(session.recover(error))
            assertEquals(listOf("content://picker/sound"), failed)
            verify(player, times(2)).setMediaSource(primary, false)
        } finally { session.close() }
    }

    @Test fun externalPcmSyncInsertsAndDropsFramesWithoutChangingTheMediaPeriod() {
        val sync = ExternalAudioSyncProcessor()
        sync.external = true
        sync.syncMs = 2
        sync.configure(androidx.media3.common.audio.AudioProcessor.AudioFormat(1000, 1, C.ENCODING_PCM_16BIT))
        sync.flush()
        val input = java.nio.ByteBuffer.wrap(byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8))
        sync.queueInput(input)
        assertEquals(0, input.position())
        assertEquals(0, sync.output.int)
        sync.queueInput(input)
        assertEquals(8, sync.output.remaining())
        sync.syncMs = -1
        input.rewind()
        sync.queueInput(input)
        assertEquals(0x0708, java.lang.Short.toUnsignedInt(sync.output.order(java.nio.ByteOrder.BIG_ENDIAN).short))
        sync.flush()
        input.rewind()
        sync.queueInput(input)
        assertEquals(6, sync.output.remaining())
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

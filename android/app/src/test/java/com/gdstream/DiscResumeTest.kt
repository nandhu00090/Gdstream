package com.gdstream

import androidx.media3.common.C
import androidx.media3.datasource.ByteArrayDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.StatsDataSource
import androidx.media3.exoplayer.source.BundledExtractorsAdapter
import androidx.media3.extractor.DiscardingTrackOutput
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class DiscResumeTest {
    @Test fun initialDiscoveryOpensOnlyTheSavedClpiOrDvdSegmentAndLaterCanSeekBackToZero() {
        val requestedUs = 3_164_000_000L
        for (dvd in listOf(false, true)) {
            val segmentBytes = if (dvd) 2048L * 512 else 188L * 8192
            val offset = 512 * segmentBytes
            val profile = BluRayProfile(6_300_000_000L,
                listOf(BluRayPoint(0, 0), BluRayPoint(requestedUs - 1_000_000, offset)), emptyList())
            val segments = (0..512).map { DvdProxy.Segment(it * segmentBytes, (it + 1) * segmentBytes, 6_175_000L) }
            val map: SeekMap = if (dvd) DvdTitleSeekMap(segments, segments.runningFold(0L) { t, seg -> t + seg.durationUs })
                else BluRaySeekMap(profile)
            val point = map.getSeekPoints(requestedUs).first
            assertEquals(offset, point.position)
            val media = javaClass.getResourceAsStream(if (dvd) "/dvd/interlaced.vob.bin" else "/bluray/hdmv.ts.bin")!!.use { it.readBytes() }
            val bytes = ByteArrayDataSource(media)
            val opened = mutableListOf<Long>()
            val network = object : DataSource by bytes {
                override fun open(dataSpec: DataSpec): Long {
                    opened += dataSpec.position
                    if (opened.size == 1) throw HttpDataSource.InvalidResponseCodeException(
                        502, "Bad Gateway", null, emptyMap(), dataSpec, byteArrayOf())
                    return bytes.open(dataSpec.buildUpon().setPosition(0).build())
                }
            }
            val source = StatsDataSource(DiscResumeDataSource(BluRaySeekDataSource(network)))
            val adapter = BundledExtractorsAdapter(ExtractorsFactory {
                val reader = if (dvd) IndexedDvdExtractor(map) else BluRayTsExtractor(profile)
                arrayOf(DiscResumeExtractor(reader, point, requestedUs))
            })
            val output = object : ExtractorOutput {
                override fun track(id: Int, type: Int): TrackOutput = DiscardingTrackOutput()
                override fun endTracks() {}
                override fun seekMap(seekMap: SeekMap) { assertEquals(offset, seekMap.getSeekPoints(requestedUs).first.position) }
            }
            val uri = android.net.Uri.parse("http://localhost/zip/id/feature")
            fun open(at: Long) {
                val length = source.open(DataSpec.Builder().setUri(uri).setPosition(at).build())
                adapter.init(source, uri, source.responseHeaders, at,
                    if (length == C.LENGTH_UNSET.toLong()) length else at + length, output)
            }
            try {
                open(0)
                adapter.seek(0, 0)
                val next = PositionHolder()
                assertEquals(Extractor.RESULT_SEEK, adapter.read(next))
                assertTrue(opened.isEmpty())
                source.close()
                open(next.position)
                assertEquals(Extractor.RESULT_CONTINUE, adapter.read(next))
                assertEquals(listOf(offset, offset), opened)
                source.close()
                open(0)
                adapter.seek(0, 0)
                assertEquals(Extractor.RESULT_CONTINUE, adapter.read(next))
                assertEquals(listOf(offset, offset, 0L), opened)
            } finally { source.close(); adapter.release() }
        }
    }
}

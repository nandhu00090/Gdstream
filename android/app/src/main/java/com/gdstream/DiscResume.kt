package com.gdstream

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorInput
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.ForwardingExtractorInput
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.SeekPoint
import androidx.media3.extractor.ts.PsExtractor

/** ProgressiveMediaPeriod always starts discovery at byte zero. For an indexed resume its
 * single extractor requests RESULT_SEEK before reading. Keep that first open local. */
internal class DiscResumeDataSource(private val upstream: DataSource) : DataSource by upstream {
    private var first = true
    private var discoveryUri: Uri? = null

    override fun open(dataSpec: DataSpec): Long {
        val discovery = first && dataSpec.position == 0L
        first = false
        if (!discovery) return upstream.open(dataSpec)
        discoveryUri = dataSpec.uri
        return C.LENGTH_UNSET.toLong()
    }

    override fun getUri(): Uri? = discoveryUri ?: upstream.uri
    override fun getResponseHeaders() = if (discoveryUri != null) emptyMap() else upstream.responseHeaders
    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        check(discoveryUri == null) { "Indexed disc discovery must seek before reading" }
        return upstream.read(buffer, offset, length)
    }

    override fun close() {
        if (discoveryUri == null) upstream.close() else discoveryUri = null
    }
}

internal class DiscResumeExtractor(private val delegate: Extractor, private val start: SeekPoint,
                                   private val requestedUs: Long) : Extractor by delegate {
    private var discovery = true
    private var reopen = false

    override fun seek(position: Long, timeUs: Long) {
        reopen = discovery && position == 0L && timeUs == 0L
        discovery = false
        if (reopen) delegate.seek(start.position, requestedUs) else delegate.seek(position, timeUs)
    }

    override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int {
        if (!reopen) return delegate.read(input, seekPosition)
        reopen = false
        seekPosition.position = start.position
        return Extractor.RESULT_SEEK
    }
}

internal class DvdTitleSeekMap(private val segments: List<DvdProxy.Segment>, private val startsUs: List<Long>) : SeekMap {
    override fun isSeekable() = true
    override fun getDurationUs() = startsUs.last()
    override fun getSeekPoints(timeUs: Long): SeekMap.SeekPoints {
        val found = startsUs.binarySearch(timeUs)
        val index = (if (found < 0) -found - 2 else found).coerceIn(0, segments.lastIndex)
        return SeekMap.SeekPoints(SeekPoint(startsUs[index], segments[index].start))
    }
}

/** A raw VOB already has a title timeline. Let PsExtractor discover tracks at the selected
 * VOBU without doing a second duration scan or counting the skipped movie as discovery bytes. */
internal class IndexedDvdExtractor(private val map: SeekMap, private val ps: Extractor = PsExtractor()) : Extractor by ps {
    private var discoveryStart = 0L

    override fun init(output: ExtractorOutput) = ps.init(object : ExtractorOutput by output {
        override fun seekMap(seekMap: SeekMap) = output.seekMap(map)
    })

    override fun seek(position: Long, timeUs: Long) {
        discoveryStart = position
        ps.seek(position, map.getSeekPoints(timeUs).first.timeUs)
    }

    override fun read(input: ExtractorInput, seekPosition: PositionHolder) =
        ps.read(object : ForwardingExtractorInput(input) {
            override fun getLength() = C.LENGTH_UNSET.toLong()
            override fun getPosition() = input.position - discoveryStart
            override fun getPeekPosition() = input.peekPosition - discoveryStart
        }, seekPosition)
}

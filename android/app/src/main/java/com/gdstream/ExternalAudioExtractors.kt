package com.gdstream

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.*
import androidx.media3.extractor.ts.Ac3Extractor
import androidx.media3.extractor.ts.Ac3Reader
import androidx.media3.extractor.ts.TsPayloadReader.TrackIdGenerator

/** Media3's constant-bitrate option does not cover elementary AC-3 / E-AC-3.
 * Keep its sniffer and frame reader, and index actual frame boundaries (also valid for VBR). */
internal class ExternalAudioExtractors : ExtractorsFactory {
    private val defaults = DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true)
    override fun createExtractors() = withDolbyIndex(defaults.createExtractors())
    override fun createExtractors(uri: Uri, responseHeaders: Map<String, List<String>>) =
        withDolbyIndex(defaults.createExtractors(uri, responseHeaders))

    private fun withDolbyIndex(extractors: Array<Extractor>) = extractors.apply {
        for (i in indices) if (this[i] is Ac3Extractor) this[i] = IndexedDolbyAudio(this[i])
    }
}

internal class IndexedDolbyAudio(private val sniffer: Extractor) : Extractor by sniffer {
    private val reader = Ac3Reader(MimeTypes.AUDIO_AC3)
    private val chunk = ParsableByteArray(64 * 1024)
    private var chunkStart = 0L
    private val index = IndexSeekMap(longArrayOf(0), longArrayOf(0), C.TIME_UNSET)
    private var skipUntilUs = C.TIME_UNSET

    override fun init(output: ExtractorOutput) {
        reader.createTracks(object : ExtractorOutput by output {
            override fun track(id: Int, type: Int): TrackOutput {
                val track = output.track(id, type)
                return object : TrackOutput by track {
                    override fun sampleData(data: ParsableByteArray, length: Int) {
                        if (skipUntilUs != C.TIME_UNSET) data.skipBytes(length) else track.sampleData(data, length)
                    }

                    override fun sampleMetadata(timeUs: Long, flags: Int, size: Int, offset: Int, cryptoData: TrackOutput.CryptoData?) {
                        synchronized(index) {
                            if (!index.isTimeUsInIndex(timeUs, 500_000L))
                                index.addSeekPoint(timeUs, chunkStart + chunk.position - size - offset)
                        }
                        if (skipUntilUs == C.TIME_UNSET) track.sampleMetadata(timeUs, flags, size, offset, cryptoData)
                        else if (skipUntilUs - timeUs <= 100_000L) skipUntilUs = C.TIME_UNSET
                    }
                }
            }
        }, TrackIdGenerator(0, 1))
        output.endTracks()
        output.seekMap(object : SeekMap by index {
            override fun getSeekPoints(timeUs: Long) = synchronized(index) { index.getSeekPoints(timeUs) }
            override fun isSeekable() = true
        })
        reader.packetStarted(0, 0)
    }

    override fun seek(position: Long, timeUs: Long) {
        val indexedTime = synchronized(index) { index.getTimeUs(position) }
        reader.seek()
        reader.packetStarted(indexedTime, 0)
        // Media3 discards preroll up to the requested position. Keep at least one full Dolby frame.
        skipUntilUs = if (timeUs - indexedTime > 100_000L) timeUs else C.TIME_UNSET
    }

    override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int {
        chunkStart = input.position
        val count = input.read(chunk.data, 0, chunk.capacity())
        if (count == C.RESULT_END_OF_INPUT) return Extractor.RESULT_END_OF_INPUT
        chunk.setPosition(0)
        chunk.setLimit(count)
        reader.consume(chunk)
        return Extractor.RESULT_CONTINUE
    }
}

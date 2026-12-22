package com.gdstream

import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.C
import androidx.media3.common.util.TimestampAdjuster
import androidx.media3.extractor.*
import androidx.media3.extractor.text.DefaultSubtitleParserFactory
import androidx.media3.extractor.text.SubtitleParser
import androidx.media3.extractor.text.SubtitleTranscodingExtractorOutput
import androidx.media3.extractor.ts.*

internal class BluRaySeekMap(private val profile: BluRayProfile) : SeekMap {
    val clpi = BluRayClpiSeek(profile.points)
    override fun isSeekable() = profile.points.size >= 2 && profile.durationUs > 0
    override fun getDurationUs() = profile.durationUs
    override fun getSeekPoints(timeUs: Long): SeekMap.SeekPoints {
        val points = profile.points
        val index = clpi.floorIndex(timeUs)
        val point = points[index]
        val first = SeekPoint(point.timeUs, point.position)
        val next = points.getOrNull(index + 1)
        return if (next != null && point.timeUs < timeUs) SeekMap.SeekPoints(first, SeekPoint(next.timeUs, next.position)) else SeekMap.SeekPoints(first)
    }
}

/** Reads the 188-byte view of a registered Blu-ray or standalone BDAV source. */
internal class BluRayTsExtractor(private val profile: BluRayProfile?, dolbyVision: Boolean = false,
                                private val subtitleParser: SubtitleParser.Factory = DefaultSubtitleParserFactory(),
                                bufferedDialogues: BufferedPgsDialogues? = null, private val corePids: Set<Int> = emptySet(),
                                private val registerHdPid: (Int) -> Unit = {},
                                private val audioMuted: (Int) -> Boolean = { false }) : Extractor {
    private val pgsParser = DiscPgsParserFactory(subtitleParser, bufferedDialogues)
    private fun pgsReader(language: String?) = BluRayPgsReader(streams.values.toList(), language) { pgsParser.sampleTimeUs = it }
    private val dv = if (dolbyVision && profile?.streams?.any { it.pid == 0x1011 && it.type == 0x24 && it.height == 2160 } == true &&
        profile.streams.any { it.pid == 0x1015 && it.type == 0x24 }) BluRayDolbyVision() else null
    private val pcr = profile?.pcrIndex
    private val indexed: SeekMap? = if (pcr != null && profile != null) object : SeekMap {
        override fun getDurationUs() = profile.durationUs
        override fun isSeekable() = true
        override fun getSeekPoints(timeUs: Long) =
            SeekMap.SeekPoints(SeekPoint(timeUs, pcr.estimate(timeUs).position))
    } else profile?.let { BluRaySeekMap(it) }?.takeIf { it.isSeekable }
    private val clpi = (indexed as? BluRaySeekMap)?.clpi
    private var pendingVideoAnchorUs = C.TIME_UNSET
    private var checkSeekUs = 0L
    private var remainingProbes = 0
    private var inputLength = C.LENGTH_UNSET.toLong()
    private val videoReaders = ArrayList<EndOfInputPayloadReader>()
    private val pidReaders = ArrayList<BluRayPidReader>()
    private val announcedAudio = HashSet<Int>()
    private val audioTracks = profile?.audio.orEmpty().associateByTo(linkedMapOf()) { it.pid }
    private val streams = profile?.streams.orEmpty().associateByTo(linkedMapOf()) { it.pid }
    private val primaryLanguage = profile?.primaryLanguageHint.orEmpty().ifBlank {
        inferLanguageCodeFromName(profile?.discLabel.orEmpty())
    }
    // CLPI can point to an open-GOP I-picture. Read AVC slice headers even when
    // the transport omits the optional access unit delimiter or random access flag.
    private val avcFlags = if (clpi == null) 0 else DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS or
        DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
    private val fallback = DefaultTsPayloadReaderFactory(DefaultTsPayloadReaderFactory.FLAG_ENABLE_HDMV_DTS_AUDIO_STREAMS or avcFlags)
    private val clock = TimestampAdjuster(0)
    // Some discs omit quiet subtitle PIDs from the initial PMT. The MPLS still
    // identifies those streams before Media3 closes track discovery.
    private val playlistPgs = streams.values.filter { it.type == 0x90 }
        .associate { it.pid to PesReader(pgsReader(it.language)) }
    private val payloads = object : TsPayloadReader.Factory {
        override fun createInitialPayloadReaders() = fallback.createInitialPayloadReaders().apply {
            playlistPgs.forEach { (pid, reader) -> put(pid, reader) }
        }
        override fun createPayloadReader(streamType: Int, esInfo: TsPayloadReader.EsInfo): TsPayloadReader =
            BluRayPidReader(profile?.audio.orEmpty(), streamType, dv != null, ::pmtAudioFormat,
                { pid -> audioMuted(pid) && pid in announcedAudio }) { pid, pmtType ->
                val resolved = if (pid in playlistPgs || (pid in 0x1200..0x121f || pid in 0x12a0..0x12bf) &&
                    pmtType in listOf(-1, 6)) 0x90 else pmtType
                val stream = streams[pid] ?: BluRayStream(pid, resolved)
                val lang = sequenceOf(stream.language.takeIf { resolved == 0x90 }, esInfo.language, audioTracks[pid]?.language, stream.language,
                    primaryLanguage.takeIf { stream.audio && (audioTracks.keys.firstOrNull() ?: pid) == pid })
                    .firstOrNull { !it.isNullOrBlank() && it != "und" }
                streams[pid] = stream.copy(type = resolved, language = lang.orEmpty())
                val hd = resolved == 0x85 || resolved == 0x86
                if (hd) registerHdPid(pid)
                val coreOnly = hd && pid in corePids
                if (stream.audio) audioTracks[pid] = BluRayAudio(pid, if (coreOnly) 0x82 else resolved, lang.orEmpty())
                playlistPgs[pid] ?: reader(resolved, coreOnly, TsPayloadReader.EsInfo(esInfo.streamType, lang, esInfo.audioType, esInfo.dvbSubtitleInfos, esInfo.descriptorBytes))
            }.also(pidReaders::add)
        private fun reader(streamType: Int, coreOnly: Boolean, esInfo: TsPayloadReader.EsInfo): TsPayloadReader? = when (streamType) {
            0x81, 0x84, 0xa1 -> PesReader(Ac3Reader(esInfo.language, 0, androidx.media3.common.MimeTypes.VIDEO_MP2T))
            0x83 -> PesReader(BluRayTrueHdReader(audioTracks.values.toList(), esInfo.language))
            0x90 -> PesReader(pgsReader(esInfo.language))
            0x24 -> fallback.createPayloadReader(streamType, esInfo)!!.let {
                EndOfInputPayloadReader(dv?.payload(it) ?: BaseLayerPayloadReader(it)).also(videoReaders::add)
            }
            0x80 -> PesReader(HdmvPcmReader(audioTracks.values.toList(), esInfo.language))
            0x82, 0x85, 0x86, 0x8a, 0xa2 -> PesReader(BluRayDtsReader(streamType != 0x82, audioTracks.values.toList(), esInfo.language,
                coreOnly = coreOnly, requiresCore = streamType == 0x85 || streamType == 0x86))
            else -> fallback.createPayloadReader(streamType, esInfo)
        }
    }
    private fun pmtAudioFormat(pid: Int, type: Int, formatId: String): Format? {
        val mime = when (type) {
            0x81 -> MimeTypes.AUDIO_AC3
            0x82 -> MimeTypes.AUDIO_DTS
            0x83 -> MimeTypes.AUDIO_TRUEHD
            0x84, 0xa1 -> MimeTypes.AUDIO_E_AC3
            0x85, 0x86 -> if (pid in corePids) MimeTypes.AUDIO_DTS else MimeTypes.AUDIO_DTS_HD
            else -> return null
        }
        val layout = streams[pid]?.layout.orEmpty().substringBefore(' ').split('.')
        val channels = layout.mapNotNull { it.toIntOrNull() }.sum()
        return Format.Builder().setId(formatId).setContainerMimeType(MimeTypes.VIDEO_MP2T)
            .setSampleMimeType(mime).setChannelCount(channels.takeIf { it > 0 && pid !in corePids } ?: Format.NO_VALUE).build()
    }

    private var subtitles: SubtitleTranscodingExtractorOutput? = null
    private val delegate = TsExtractor(TsExtractor.MODE_SINGLE_PMT, TsExtractor.FLAG_EMIT_RAW_SUBTITLE_DATA,
        subtitleParser, clock, payloads, 600 * 188)
    override fun sniff(input: ExtractorInput) = delegate.sniff(input)
    override fun init(output: ExtractorOutput) {
        // Both pre-bound playlist PIDs and PMT-discovered PIDs use this one cue transcoder.
        val transcoded = SubtitleTranscodingExtractorOutput(output, pgsParser)
        subtitles = transcoded
        playlistPgs.forEach { (pid, reader) ->
            reader.init(clock, transcoded, TsPayloadReader.TrackIdGenerator(pid, 8192))
        }
        delegate.init(object : ExtractorOutput {
            override fun track(id: Int, type: Int): TrackOutput {
                val target = transcoded.track(id, type)
                val audioIdx = audioTracks.keys.indexOf(id)
                val audio = audioTracks[id]
                return object : TrackOutput by target {
                    override fun format(format: Format) {
                        val enriched = if (audio != null && type == C.TRACK_TYPE_AUDIO) {
                            val ch = audioChannelLabel(format.channelCount)
                            val lang = audio.language.takeIf { it.isNotBlank() && it != "und" } ?: format.language
                            format.buildUpon().setLanguage(lang)
                                .setLabel(audio.copy(language = lang.orEmpty()).displayLabel(audioIdx, ch)).build()
                        } else format
                        if (type == C.TRACK_TYPE_AUDIO) {
                            announcedAudio.add(id)
                            DebugLogger.log("ISO_AUDIO_FORMAT", "pid=$id id=${enriched.id} mime=${enriched.sampleMimeType} channels=${enriched.channelCount} rate=${enriched.sampleRate} language=${enriched.language} label=${enriched.label}")
                        }
                        if (type == C.TRACK_TYPE_VIDEO) {
                            val mode = if (enriched.sampleMimeType == "video/dolby-vision") "DV"
                                else if (enriched.colorInfo?.colorTransfer in listOf(C.COLOR_TRANSFER_ST2084, C.COLOR_TRANSFER_HLG)) "HDR10" else "SDR"
                            DebugLogger.log("ISO_VIDEO_FORMAT", "pid=$id mode=$mode mime=${enriched.sampleMimeType} codecs=${enriched.codecs}")
                        }
                        // DecoderAudioRenderer carries customData through FFmpeg's raw PCM
                        // output even when the decoder itself reports just two channels.
                        val tagSource = type == C.TRACK_TYPE_AUDIO && enriched.customData == null &&
                            PcmBufferPolicy.lossless(enriched.sampleMimeType)
                        target.format(if (tagSource) enriched.buildUpon().setCustomData(enriched.sampleMimeType).build() else enriched)
                    }
                }
            }
            override fun endTracks() = output.endTracks()
            override fun seekMap(seekMap: SeekMap) {
                DebugLogger.log("ISO_SEEK_MAP", "source=${if (pcr != null) "sparse PCR" else if (indexed != null) "CLPI" else "PCR"} points=${pcr?.pointCount ?: profile?.points?.size ?: 0} durationUs=${profile?.durationUs ?: 0}")
                val duration = profile?.durationUs ?: 0
                val measured = if (duration > 0 && inputLength >= 188) object : SeekMap {
                    override fun getDurationUs() = duration
                    override fun isSeekable() = true
                    override fun getSeekPoints(timeUs: Long): SeekMap.SeekPoints {
                        if (seekMap.isSeekable) {
                            // The proxy strips the four arrival-time bytes. Start PCR probes on its TS grid.
                            val points = seekMap.getSeekPoints(timeUs)
                            fun align(p: SeekPoint) = SeekPoint(p.timeUs, p.position / 188 * 188)
                            return SeekMap.SeekPoints(align(points.first), align(points.second))
                        }
                        val fraction = timeUs.coerceIn(0L, duration).toDouble() / duration
                        val packet = (fraction * (inputLength / 188)).toLong().coerceAtMost(inputLength / 188 - 1)
                        return SeekMap.SeekPoints(SeekPoint(timeUs, packet * 188))
                    }
                } else seekMap
                output.seekMap(indexed ?: measured)
            }
        })
    }
    private fun measureClock(input: ExtractorInput, index: StandalonePcrIndex): BluRayPoint? {
        val length = minOf(188L * 3072, (input.length - input.position).coerceAtLeast(0)).toInt()
        val bytes = ByteArray(188 * 256)
        try {
            var peeked = 0
            while (peeked + 188 <= length) {
                val count = minOf(bytes.size, length - peeked) / 188 * 188
                if (!input.peekFully(bytes, 0, count, true)) break
                index.sample(bytes, 188, input.position + peeked, count)?.let { return it }
                peeked += count
            }
            return null
        } finally { input.resetPeekPosition() }
    }

    // CLPI indexes video presentation time. DTS preroll or a sparse subtitle PES can arrive
    // first at the new byte offset. Seed the shared clock before any PID can set its epoch.
    private fun anchorClpiClock(input: ExtractorInput, pointUs: Long) {
        val pid = profile?.streams?.firstOrNull { it.video && it.pid != 0x1015 }?.pid ?: 0x1011
        val bytes = ByteArray(188 * 32)
        try {
            repeat(32) {
                val length = ExtractorUtil.peekToLength(input, bytes, 0, bytes.size)
                for (p in 0..length - 188 step 188) {
                    fun u(i: Int) = bytes[i].toInt() and 255
                    if (u(p) != 0x47 || u(p + 1) and 0xc0 != 0x40 || u(p + 3) and 0xd0 != 0x10 ||
                        ((u(p + 1) and 31) shl 8 or u(p + 2)) != pid) continue
                    val pes = p + 4 + if (u(p + 3) and 32 != 0) 1 + u(p + 4) else 0
                    if (pes + 14 > p + 188 || u(pes) != 0 || u(pes + 1) != 0 || u(pes + 2) != 1 ||
                        u(pes + 7) and 128 == 0 || u(pes + 8) < 5) continue
                    val t = pes + 9
                    if (u(t) and 1 == 0 || u(t + 2) and 1 == 0 || u(t + 4) and 1 == 0) continue
                    val pts = ((u(t).toLong() and 14) shl 29) or (u(t + 1).toLong() shl 22) or
                        ((u(t + 2).toLong() and 254) shl 14) or (u(t + 3).toLong() shl 7) or (u(t + 4) ushr 1).toLong()
                    clock.adjustTsTimestamp(pts)
                    DebugLogger.log("ISO_CLPI_CLOCK", "pid=$pid videoPts90k=$pts pointUs=$pointUs")
                    return
                }
                if (length < bytes.size) return
            }
        } finally { input.resetPeekPosition() }
    }

    override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int {
        clpi?.requiredReopen(input.position)?.let { target ->
            DebugLogger.log("ISO_CLPI_REOPEN", "requestedUs=$checkSeekUs opened=${input.position} target=$target")
            seekPosition.position = target
            return Extractor.RESULT_SEEK
        }
        if (pendingVideoAnchorUs != C.TIME_UNSET) {
            anchorClpiClock(input, pendingVideoAnchorUs)
            pendingVideoAnchorUs = C.TIME_UNSET
        }
        inputLength = input.length
        if (pcr != null && remainingProbes > 0) {
            remainingProbes--
            // Correct VBR interpolation from the local clock before the delegate consumes any packets.
            val measured = measureClock(input, pcr)
            if (measured != null && (measured.timeUs > checkSeekUs || checkSeekUs - measured.timeUs > 2_000_000)) {
                val corrected = pcr.estimate(checkSeekUs)
                if (corrected.position != input.position) {
                    seekPosition.position = corrected.position
                    return Extractor.RESULT_SEEK
                }
            }
            remainingProbes = 0
        }
        val source = if (indexed == null) input else object : ForwardingExtractorInput(input) {
            override fun getLength() = C.LENGTH_UNSET.toLong()
        }
        return delegate.read(source, seekPosition).also {
            if (it == Extractor.RESULT_END_OF_INPUT) {
                pidReaders.forEach { reader -> reader.finish() }
                videoReaders.forEach { reader -> reader.finish() }
                dv?.finish()
            }
        }
    }
    override fun seek(position: Long, timeUs: Long) {
        checkSeekUs = timeUs
        remainingProbes = if (pcr != null && position > 0) 2 else 0
        val target = clpi?.begin(position, timeUs)
        val pointTime = target?.timeUs ?: pcr?.estimate(timeUs)?.timeUs ?: timeUs
        val targetPosition = target?.position ?: position
        DebugLogger.log(if (pcr == null) "ISO_CLPI_SEEK" else "BDAV_PCR_SEEK", "position=$position requestedUs=$timeUs pointUs=$pointTime target=$targetPosition indexed=${indexed != null}")
        dv?.reset()
        subtitles?.resetSubtitleParsers()
        delegate.seek(targetPosition, pointTime)
        if (target != null) {
            clock.reset(pointTime)
            pendingVideoAnchorUs = if (targetPosition > 0) pointTime else C.TIME_UNSET
        }
    }
    override fun release() = delegate.release()
}

/** HDMV PID 0x1015 is a dependent enhancement stream, never an independently renderable video. */
internal class BaseLayerPayloadReader(private val reader: TsPayloadReader) : TsPayloadReader {
    private var enhancement = false
    override fun init(adjuster: TimestampAdjuster, output: ExtractorOutput, ids: TsPayloadReader.TrackIdGenerator) {
        ids.generateNewId()
        enhancement = ids.trackId == 0x1015
        if (!enhancement) reader.init(adjuster, output, TsPayloadReader.TrackIdGenerator(ids.trackId, 8192))
    }
    override fun seek() { if (!enhancement) reader.seek() }
    override fun consume(data: androidx.media3.common.util.ParsableByteArray, flags: Int) {
        if (enhancement) data.skipBytes(data.bytesLeft()) else reader.consume(data, flags)
    }
}

/** Forwards the same empty-PUSI EOF signal Media3 sends to unwrapped PES readers. */
internal class EndOfInputPayloadReader(private val reader: TsPayloadReader) : TsPayloadReader {
    private var initialized = false
    private var finished = false
    override fun init(adjuster: TimestampAdjuster, output: ExtractorOutput, ids: TsPayloadReader.TrackIdGenerator) {
        reader.init(adjuster, output, ids)
        initialized = true
        finished = false
    }
    override fun consume(data: androidx.media3.common.util.ParsableByteArray, flags: Int) = reader.consume(data, flags)
    override fun seek() {
        finished = false
        reader.seek()
    }
    fun finish() {
        if (!initialized || finished) return
        finished = true
        reader.consume(androidx.media3.common.util.ParsableByteArray(), TsPayloadReader.FLAG_PAYLOAD_UNIT_START_INDICATOR)
    }
}

/** Resolve private/incorrect PMT audio types from CLPI only after Media3 supplies the actual PID. */
internal class BluRayPidReader(
    private val audio: List<BluRayAudio>, private val advertisedType: Int, private val dualPidDv: Boolean,
    private val pmtFormat: (Int, Int, String) -> Format?,
    private val audioMuted: (Int) -> Boolean = { false },
    private val create: (Int, Int) -> TsPayloadReader?
) : TsPayloadReader {
    private var reader: TsPayloadReader? = null
    private var pid = -1
    private var isAudio = false
    private var skippingAudio = false
    override fun init(adjuster: TimestampAdjuster, output: ExtractorOutput, ids: TsPayloadReader.TrackIdGenerator) {
        ids.generateNewId()
        pid = ids.trackId
        val type = if (dualPidDv && (pid == 0x1011 || pid == 0x1015)) 0x24
            else audio.firstOrNull { it.pid == pid && pid in 0x1100..0x111f }?.type ?: advertisedType
        val freshIds = TsPayloadReader.TrackIdGenerator(ids.formatId.substringBefore('/', "").toIntOrNull() ?: Int.MIN_VALUE, pid, 8192)
        isAudio = pid in 0x1100..0x111f || type in listOf(0x80, 0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x8a, 0xa1, 0xa2)
        reader = create(pid, type)
        // Publish the PMT format before endTracks, even when the first audio PES is far away.
        // The elementary reader refines the same track and format ID when its first frame arrives.
        pmtFormat(pid, type, ids.formatId)?.let { output.track(pid, C.TRACK_TYPE_AUDIO).format(it) }
        reader?.init(adjuster, output, freshIds)
        if (pid in 0x1100..0x111f) DebugLogger.log("ISO_AUDIO_BIND", "pid=$pid type=$type active=${reader != null}")
    }
    override fun consume(data: androidx.media3.common.util.ParsableByteArray, flags: Int) {
        if (isAudio && audioMuted(pid)) {
            if (!skippingAudio) reader?.seek()
            skippingAudio = true
            data.skipBytes(data.bytesLeft())
            return
        }
        // PesReader waits for the next payload-unit start after seek if audio is re-enabled.
        skippingAudio = false
        reader?.consume(data, flags) ?: data.skipBytes(data.bytesLeft())
    }
    override fun seek() { reader?.seek() }
    fun finish() {
        (reader as? PesReader)?.consume(androidx.media3.common.util.ParsableByteArray(), TsPayloadReader.FLAG_PAYLOAD_UNIT_START_INDICATOR)
    }
}

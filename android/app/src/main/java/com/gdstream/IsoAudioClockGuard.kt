package com.gdstream

import android.os.Handler
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.text.CueGroup
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.ExoPlaybackException
import androidx.media3.common.PlaybackException
import androidx.media3.exoplayer.analytics.AnalyticsListener

/** Attached only to localhost ISO transport streams; video uses its own clock if audio cannot run. */
internal class IsoAudioClockGuard(private val player: ExoPlayer, private val onFallback: () -> Unit) : AutoCloseable, Player.Listener, AnalyticsListener {
    private companion object {
        val ac3FailureCodes = setOf(
            PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED, PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED,
            PlaybackException.ERROR_CODE_AUDIO_TRACK_OFFLOAD_INIT_FAILED, PlaybackException.ERROR_CODE_AUDIO_TRACK_OFFLOAD_WRITE_FAILED,
            PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, PlaybackException.ERROR_CODE_DECODING_FAILED,
            PlaybackException.ERROR_CODE_DECODING_RESOURCES_RECLAIMED
        )
    }
    // The progressive factory survives prepare(), while the failed period and its samples do not.
    // Publish immutable snapshots across the player and extractor threads.
    @Volatile var corePids = emptySet<Int>()
        private set
    private val coreCapable = java.util.concurrent.ConcurrentHashMap.newKeySet<Int>()
    fun registerHdPid(pid: Int) { coreCapable.add(pid) }
    @Volatile private var pendingCorePid: Int? = null
    fun skipAudio(pid: Int) = audioDisabled || pendingCorePid?.let { it != pid } == true
    @Volatile private var audioDisabled = false
    private val policy = IsoAudioPolicy()
    private val handler = Handler(player.applicationLooper)
    private var lastAudioGroups = emptyList<Tracks.Group>()
    private var configured = false
    private var closed = false
    private var firstFrame = false
    private var selectedKey: String? = null
    private var retriedDiscontinuity = false
    private val clock = IsoClockProgress { android.os.SystemClock.elapsedRealtime() }

    private fun key(group: Tracks.Group, index: Int) = "${group.mediaTrackGroup.id}:$index:${group.getTrackFormat(index).sampleMimeType}"
    private fun selectAudio(rejectSelected: Boolean, failedFormat: Format? = null): Boolean {
        // Media3 can clear currentTracks as it enters STATE_IDLE on a fatal renderer error.
        val groups = player.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }.ifEmpty { lastAudioGroups }
        if (rejectSelected) {
            val failed = groups.firstNotNullOfOrNull { group ->
                (0 until group.length).firstOrNull { i ->
                    val format = group.getTrackFormat(i)
                    failedFormat?.id != null && format.id == failedFormat.id
                }?.let { key(group, it) }
            }
            val selected = groups.firstNotNullOfOrNull { group ->
                (0 until group.length).firstOrNull { group.isTrackSelected(it) }?.let { key(group, it) }
            }
            (failed ?: selected ?: selectedKey)?.let(policy::reject)
        }
        val candidates = groups.flatMap { group -> (0 until group.length).map { index ->
            IsoAudioCandidate(key(group, index), group.getTrackFormat(index).sampleMimeType, group.isTrackSupported(index))
        } }
        val chosen = policy.choose(candidates)
        val params = AudioTrackCatalog.clearedParameters(player, C.TRACK_TYPE_AUDIO)
        if (chosen == null) {
            if (audioDisabled || !rejectSelected && candidates.any { it.mime == "audio/ac3" }) return false
            audioDisabled = true
            player.trackSelectionParameters = params.setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, true).build()
            DebugLogger.log("ISO_AUDIO_FALLBACK", "No playable audio remains; disabled audio renderer so video clock can advance")
        } else {
            for (group in groups) for (i in 0 until group.length) if (key(group, i) == chosen.key) {
                selectedKey = chosen.key
                player.trackSelectionParameters = params.setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                    .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, i)).build()
                DebugLogger.log(if (rejectSelected) "ISO_AUDIO_SWITCH" else "ISO_AUDIO_SELECT",
                    "track=${chosen.key} fallback=$rejectSelected supported=true")
            }
        }
        if (rejectSelected) onFallback()
        clock.reset()
        return true
    }

    override fun onCues(cueGroup: CueGroup) {
        DebugLogger.log("ISO_SUBTITLE_CUE", "timeUs=${cueGroup.presentationTimeUs} count=${cueGroup.cues.size} bitmaps=${cueGroup.cues.count { it.bitmap != null }}")
    }

    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
        clock.reset()
        if (reason == Player.DISCONTINUITY_REASON_SEEK) retriedDiscontinuity = false
    }

    override fun onAudioSinkError(eventTime: AnalyticsListener.EventTime, audioSinkError: Exception) {
        // The sink handles nonfatal timestamp jumps itself; give the new clock time to settle.
        if (audioSinkError is androidx.media3.exoplayer.audio.AudioSink.UnexpectedDiscontinuityException) clock.reset()
    }

    override fun onTracksChanged(tracks: Tracks) {
        val groups = tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
        if (groups.isNotEmpty()) lastAudioGroups = groups
        pendingCorePid?.let { pid ->
            for (group in groups) for (i in 0 until group.length) {
                val format = group.getTrackFormat(i)
                if (format.id?.substringAfterLast('/')?.toIntOrNull() == pid && format.sampleMimeType == "audio/vnd.dts") {
                    pendingCorePid = null
                    configured = true
                    if (!group.isTrackSupported(i)) {
                        selectAudio(true, format)
                        return
                    }
                    selectedKey = key(group, i)
                    player.trackSelectionParameters = AudioTrackCatalog.clearedParameters(player, C.TRACK_TYPE_AUDIO)
                        .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                        .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, i)).build()
                    clock.reset()
                    return
                }
            }
        }
        val selected = groups.firstNotNullOfOrNull { group ->
            (0 until group.length).firstOrNull { group.isTrackSelected(it) }?.let { key(group, it) }
        }
        if (selected != null && selected != selectedKey) { selectedKey = selected; clock.reset() }
        if (audioDisabled && tracks.groups.any { it.type == C.TRACK_TYPE_AUDIO && it.isSelected }) {
            audioDisabled = false
            clock.reset()
        }
        if (!configured && tracks.groups.any { it.type == C.TRACK_TYPE_AUDIO }) {
            configured = true
            selectAudio(false)
        }
    }

    override fun onRenderedFirstFrame(eventTime: AnalyticsListener.EventTime, output: Any, renderTimeMs: Long) {
        firstFrame = true
        clock.reset()
    }

    fun recover(error: PlaybackException): Boolean {
        val renderer = error as? ExoPlaybackException
        val sinkFailure = error.errorCode in setOf(PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED,
            PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED, PlaybackException.ERROR_CODE_AUDIO_TRACK_OFFLOAD_INIT_FAILED,
            PlaybackException.ERROR_CODE_AUDIO_TRACK_OFFLOAD_WRITE_FAILED)
        val audio = sinkFailure || renderer != null && renderer.type == ExoPlaybackException.TYPE_RENDERER &&
            (renderer.rendererFormat?.sampleMimeType?.startsWith("audio/") == true ||
                (renderer.rendererIndex in 0 until player.rendererCount && player.getRendererType(renderer.rendererIndex) == C.TRACK_TYPE_AUDIO))
        if (!audio || audioDisabled && C.TRACK_TYPE_AUDIO in player.trackSelectionParameters.disabledTrackTypes) return false
        DebugLogger.log("ISO_AUDIO_ERR", isoFailureDetails(error))
        val timestampJump = generateSequence<Throwable>(error) { it.cause }
            .any { it is androidx.media3.exoplayer.audio.AudioSink.UnexpectedDiscontinuityException }
        if (timestampJump && !retriedDiscontinuity) {
            retriedDiscontinuity = true
            clock.reset()
            player.prepare()
            return true
        }
        val failed = renderer?.rendererFormat
        val pid = failed?.id?.substringAfterLast('/')?.toIntOrNull()
        if (failed?.sampleMimeType == "audio/vnd.dts.hd" && pid != null && pid in coreCapable && pid !in corePids &&
            (generateSequence<Throwable>(error) { it.cause }.take(12).any { it.javaClass.simpleName == "FfmpegDecoderException" } ||
                renderer.rendererName == "FfmpegAudioRenderer" && error.errorCode in setOf(
                    PlaybackException.ERROR_CODE_DECODING_FAILED, PlaybackException.ERROR_CODE_DECODER_INIT_FAILED))) {
            corePids = corePids + pid
            pendingCorePid = pid
            clock.reset()
            DebugLogger.log("ISO_AUDIO_CORE_FALLBACK", "pid=$pid language=${failed.language} positionMs=${player.currentPosition}")
            player.prepare()
            return true
        }
        pendingCorePid = null
        val ac3 = (renderer?.rendererFormat?.sampleMimeType ?: selectedKey?.substringAfterLast(':')) == "audio/ac3"
        if (ac3 && !timestampJump && error.errorCode !in ac3FailureCodes) return false
        if (!selectAudio(true, renderer?.rendererFormat)) return false
        player.prepare() // Reuse the existing MediaSource/player; no recursive source reload.
        return true
    }

    private fun canRejectStalledTrack(): Boolean {
        val selected = player.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO && it.isSelected }
        return selected.isNotEmpty() && selected.none { group ->
            (0 until group.length).any { group.isTrackSelected(it) && group.getTrackFormat(it).sampleMimeType == "audio/ac3" }
        }
    }

    private val watchdog = object : Runnable {
        override fun run() {
            if (closed) return
            val position = player.currentPosition
            val playing = player.playbackState == Player.STATE_READY && player.isPlaying
            if (clock.stalled(position, player.totalBufferedDuration, playing, firstFrame) &&
                !audioDisabled && configured && canRejectStalledTrack()) {
                DebugLogger.log("ISO_AUDIO_CLOCK", "Video frame rendered but position=$position unchanged with bufferedMs=${player.totalBufferedDuration}; trying next supported audio track")
                selectAudio(true)
            }
            handler.postDelayed(this, 500)
        }
    }

    init {
        player.addListener(this)
        player.addAnalyticsListener(this)
        handler.postDelayed(watchdog, 500)
    }
    override fun close() {
        closed = true
        handler.removeCallbacks(watchdog)
        player.removeListener(this)
        player.removeAnalyticsListener(this)
    }
}

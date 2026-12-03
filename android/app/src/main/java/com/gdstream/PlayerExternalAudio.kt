package com.gdstream

import android.net.Uri
import android.os.Handler
import android.os.SystemClock
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.source.MediaSource
import org.json.JSONObject
import kotlin.math.abs

/** The primary player's clock owns playback. The sidecar owns only the picked audio file. */
internal class PlayerExternalAudio(
    private val primary: ExoPlayer,
    private val createPlayer: () -> ExoPlayer,
    private val createSource: (Uri) -> MediaSource,
    private val onFallback: (String) -> Unit,
    private val onBuffering: (Boolean) -> Unit = {}
) : Player.Listener {
    private val handler = Handler(primary.applicationLooper)
    private var externalAudioPlayer: ExoPlayer? = null
    private var selectedUri: String? = null
    private var failedUri: String? = null
    private var syncMs = 0L
    private var readyLogged = false
    private var driftDirection = 0
    private var driftSamples = 0
    private var largeDriftSamples = 0
    private var speedTrim = 0
    private var nextHardSeekMs = 0L
    private var appliedParameters: PlaybackParameters? = null
    private val startAtZero = Runnable { synchronize() }
    private val driftCheck = object : Runnable {
        override fun run() {
            if (externalAudioPlayer == null) return
            synchronize(sampleDrift = true)
            handler.postDelayed(this, 500)
        }
    }

    init { primary.addListener(this); onBuffering(primary.playbackState == Player.STATE_BUFFERING) }

    fun select(type: String?, value: String?): Boolean {
        if (type != "external") {
            failedUri = null
            clear()
            return false // The normal catalog still applies the embedded track selection.
        }
        val spec = JSONObject(requireNotNull(value))
        setExternalAudioTrack(spec.getString("uri"), spec.getLong("syncMs"), spec.optDouble("volume", 1.0).toFloat())
        return true
    }

    private fun setExternalAudioTrack(path: String, offsetMs: Long, volume: Float) {
        if (failedUri == path) return
        if (path == selectedUri) {
            externalAudioPlayer?.volume = volume
            if (syncMs != offsetMs) {
                syncMs = offsetMs
                synchronize(seek = true)
            }
            return
        }
        clear(restorePrimary = false)
        selectedUri = path
        failedUri = null
        syncMs = offsetMs
        try {
            val uri = if (path.startsWith('/')) Uri.fromFile(java.io.File(path)) else Uri.parse(path)
            DebugLogger.log("EXTERNAL_AUDIO_ATTACH", "uri=$uri posMs=${primary.currentPosition} syncMs=$syncMs")
            val audio = createPlayer()
            externalAudioPlayer = audio
            primary.volume = 0f
            audio.volume = volume
            audio.addListener(object : Player.Listener {
                override fun onPlaybackStateChanged(playbackState: Int) {
                    if (audio !== externalAudioPlayer || playbackState != Player.STATE_READY) return
                    if (!readyLogged) {
                        readyLogged = true
                        synchronize()
                        DebugLogger.log("EXTERNAL_AUDIO_PLAYING", "uri=$uri posMs=${audio.currentPosition} syncMs=$syncMs")
                    }
                }
                override fun onTracksChanged(tracks: Tracks) {
                    if (audio === externalAudioPlayer && !tracks.isEmpty &&
                        tracks.groups.none { it.type == C.TRACK_TYPE_AUDIO && it.isSupported }) fail("No supported audio track")
                }
                override fun onPlayerError(error: PlaybackException) {
                    if (audio === externalAudioPlayer) fail(error.errorCodeName)
                }
            })
            audio.addAnalyticsListener(object : AnalyticsListener {
                private var nextReportMs = 0L
                override fun onAudioUnderrun(eventTime: AnalyticsListener.EventTime, bufferSize: Int,
                                             bufferSizeMs: Long, elapsedSinceLastFeedMs: Long) {
                    val now = SystemClock.elapsedRealtime()
                    if (audio === externalAudioPlayer && now >= nextReportMs) {
                        DebugLogger.log("EXTERNAL_AUDIO_UNDERRUN", "posMs=${audio.currentPosition} bufferMs=$bufferSizeMs sinceFeedMs=$elapsedSinceLastFeedMs")
                        nextReportMs = now + 10_000
                    }
                }
            })
            audio.setMediaSource(createSource(uri))
            synchronize(seek = true)
            audio.prepare()
            handler.postDelayed(driftCheck, 500)
        } catch (error: RuntimeException) { fail(error.toString()) }
    }

    private fun resetDrift() {
        driftDirection = 0
        driftSamples = 0
        largeDriftSamples = 0
        speedTrim = 0
    }

    // Sample only running clocks. Small persistent differences can be removed without
    // flushing the decoder. Hysteresis keeps the rate steady around the target.
    private fun correctDrift(audio: ExoPlayer, targetMs: Long) {
        val drift = targetMs - audio.currentPosition
        val direction = drift.compareTo(0L)
        val magnitude = abs(drift)
        if (direction != driftDirection || magnitude <= 35) resetDrift()
        if (magnitude <= 35) return
        driftDirection = direction
        driftSamples = if (magnitude >= 80) (driftSamples + 1).coerceAtMost(2) else 0
        largeDriftSamples = if (magnitude >= 600) (largeDriftSamples + 1).coerceAtMost(3) else 0
        val now = SystemClock.elapsedRealtime()
        if (largeDriftSamples >= 3 && now >= nextHardSeekMs) {
            DebugLogger.log("EXTERNAL_AUDIO_RESYNC", "driftMs=$drift targetMs=$targetMs")
            nextHardSeekMs = now + 5_000
            resetDrift()
            audio.seekTo(targetMs)
        } else if (driftSamples >= 2) {
            speedTrim = direction
        }
    }

    private fun synchronize(seek: Boolean = false, sampleDrift: Boolean = false) {
        val audio = externalAudioPlayer ?: return
        val target = primary.currentPosition + syncMs
        val pastEnd = audio.duration != C.TIME_UNSET && target >= audio.duration
        val position = target.coerceAtLeast(0L)
        // Hold at zero for negative offsets, and hold the audio clock during primary rebuffering.
        val advancing = primary.playWhenReady && primary.playbackState == Player.STATE_READY &&
            primary.playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_NONE
        handler.removeCallbacks(startAtZero)
        if (advancing && target < 0) {
            val waitMs = kotlin.math.ceil(-target / primary.playbackParameters.speed.toDouble()).toLong()
            handler.postDelayed(startAtZero, waitMs.coerceAtLeast(1L))
        }
        val play = advancing && target >= 0 && !pastEnd
        if (seek) {
            resetDrift()
            nextHardSeekMs = SystemClock.elapsedRealtime() + 5_000
            audio.seekTo(position)
        } else if (!play || !audio.isPlaying) {
            resetDrift()
        } else if (sampleDrift) {
            correctDrift(audio, position)
        }
        val base = primary.playbackParameters
        val desired = if (speedTrim == 0) base else base.withSpeed(base.speed * (1f + 0.03f * speedTrim))
        if (desired != appliedParameters) {
            appliedParameters = desired
            audio.playbackParameters = desired
        }
        if (audio.playWhenReady != play) audio.playWhenReady = play
    }

    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = synchronize()
    override fun onIsPlayingChanged(isPlaying: Boolean) = synchronize()
    override fun onPlaybackStateChanged(playbackState: Int) {
        onBuffering(playbackState == Player.STATE_BUFFERING)
        synchronize()
    }
    override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) = synchronize()
    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) =
        synchronize(seek = true)

    private fun fail(reason: String) {
        val path = selectedUri ?: return
        failedUri = path
        DebugLogger.log("EXTERNAL_AUDIO_FALLBACK", "uri=$path reason=$reason")
        clear()
        onFallback(path)
    }

    private fun clear(restorePrimary: Boolean = true) {
        handler.removeCallbacks(driftCheck)
        handler.removeCallbacks(startAtZero)
        val wasSelected = selectedUri != null
        selectedUri = null
        readyLogged = false
        appliedParameters = null
        resetDrift()
        val audio = externalAudioPlayer
        externalAudioPlayer = null
        try {
            audio?.release()
        } finally {
            if (wasSelected && restorePrimary) {
                primary.volume = 1f
            }
        }
    }

    fun close() {
        primary.removeListener(this)
        onBuffering(false)
        clear()
    }
}

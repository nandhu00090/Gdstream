package com.gdstream

import android.net.Uri
import android.os.Handler
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.MediaSource
import org.json.JSONObject
import kotlin.math.abs

/** The primary player's clock owns playback. The sidecar owns only the picked audio file. */
internal class PlayerExternalAudio(
    private val primary: ExoPlayer,
    private val createPlayer: () -> ExoPlayer,
    private val createSource: (Uri) -> MediaSource,
    private val audioSession: (Int) -> Unit,
    private val onFallback: (String) -> Unit
) : Player.Listener {
    private val handler = Handler(primary.applicationLooper)
    private var externalAudioPlayer: ExoPlayer? = null
    private var selectedUri: String? = null
    private var failedUri: String? = null
    private var syncMs = 0L
    private var readyLogged = false
    private val startAtZero = Runnable { synchronize() }
    private val driftCheck = object : Runnable {
        override fun run() {
            if (externalAudioPlayer == null) return
            synchronize()
            handler.postDelayed(this, 500)
        }
    }

    init { primary.addListener(this) }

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
                        audioSession(audio.audioSessionId)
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
            audio.setMediaSource(createSource(uri))
            synchronize(seek = true)
            audio.prepare()
            handler.postDelayed(driftCheck, 500)
        } catch (error: RuntimeException) { fail(error.toString()) }
    }

    private fun synchronize(seek: Boolean = false) {
        val audio = externalAudioPlayer ?: return
        val target = primary.currentPosition + syncMs
        val pastEnd = audio.duration != C.TIME_UNSET && target >= audio.duration
        val position = target.coerceAtLeast(0L)
        if (audio.playbackParameters != primary.playbackParameters) audio.playbackParameters = primary.playbackParameters
        if (seek || !pastEnd && audio.playbackState == Player.STATE_READY && abs(audio.currentPosition - position) > 45L)
            audio.seekTo(position)
        // Hold at zero for negative offsets, and hold the audio clock during primary rebuffering.
        val advancing = primary.playWhenReady && primary.playbackState == Player.STATE_READY &&
            primary.playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_NONE
        handler.removeCallbacks(startAtZero)
        if (advancing && target < 0) {
            val waitMs = kotlin.math.ceil(-target / primary.playbackParameters.speed.toDouble()).toLong()
            handler.postDelayed(startAtZero, waitMs.coerceAtLeast(1L))
        }
        val play = advancing && target >= 0 && !pastEnd
        if (audio.playWhenReady != play) audio.playWhenReady = play
    }

    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = synchronize()
    override fun onIsPlayingChanged(isPlaying: Boolean) = synchronize()
    override fun onPlaybackStateChanged(playbackState: Int) = synchronize()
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
        val audio = externalAudioPlayer
        externalAudioPlayer = null
        try {
            audio?.release()
        } finally {
            if (wasSelected && restorePrimary) {
                primary.volume = 1f
                audioSession(primary.audioSessionId)
            }
        }
    }

    fun close() {
        primary.removeListener(this)
        clear()
    }
}

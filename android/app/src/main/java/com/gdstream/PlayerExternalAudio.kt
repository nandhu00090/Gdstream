package com.gdstream

import android.content.Context
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlaybackException
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.FilteringMediaSource
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.extractor.DefaultExtractorsFactory
import org.json.JSONObject

/** Owns the two children on the same ExoPlayer clock, including pauses, seeks and speed changes. */
internal class PlayerExternalAudio(
    private val context: Context, private val player: ExoPlayer, private val primary: MediaSource,
    private val sync: ExternalAudioSyncProcessor, private val onFallback: (String) -> Unit
) : androidx.media3.common.Player.Listener {
    private data class Selection(val uri: Uri, val syncMs: Long)
    private var selection: Selection? = null
    private var rejected: Uri? = null
    private var restore: Pair<String?, String?>? = null
    val merged get() = selection != null

    init { player.addListener(this) }

    private fun selection(value: String?): Selection {
        val spec = JSONObject(requireNotNull(value))
        val path = spec.getString("uri")
        val uri = if (path.startsWith('/')) Uri.fromFile(java.io.File(path)) else Uri.parse(path)
        require(uri.scheme in setOf("content", "file", "http", "https"))
        return Selection(uri, spec.getLong("syncMs"))
    }

    private fun source(audio: Selection): MediaSource {
        val extractors = DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true)
        val progressive = ProgressiveMediaSource.Factory(DefaultDataSource.Factory(context), extractors)
            .createMediaSource(MediaItem.fromUri(audio.uri))
        return MergingMediaSource(false, false, primary, FilteringMediaSource(progressive, C.TRACK_TYPE_AUDIO))
    }

    private fun setSelection(audio: Selection?) {
        selection = audio
        sync.external = audio != null
        sync.syncMs = audio?.syncMs ?: 0L
        DebugLogger.log("EXTERNAL_AUDIO_ATTACH", "uri=${audio?.uri ?: "embedded"} posMs=${player.currentPosition.coerceAtLeast(0)} syncMs=${sync.syncMs}")
    }

    fun initial(type: String?, value: String?): MediaSource {
        if (type != "external") return primary
        val audio = selection(value)
        setSelection(audio)
        enableAudio()
        return source(audio)
    }

    fun select(type: String?, value: String?): Boolean {
        if (type == "external") {
            val next = selection(value)
            if (next.uri == rejected) return true // Ignore a stale prop until JS acknowledges fallback.
            if (selection?.uri != next.uri) {
                val media = source(next)
                restore = null
                replace(media, next)
            } else {
                selection = next
                sync.syncMs = next.syncMs
                chooseExternal(player.currentTracks)
            }
            return true
        }
        rejected = null
        if (!merged) return false
        restore = type to value
        replace(primary, null)
        return true
    }

    private fun enableAudio() {
        player.trackSelectionParameters = AudioTrackCatalog.clearedParameters(player, C.TRACK_TYPE_AUDIO)
            .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false).build()
    }

    private fun replace(media: MediaSource, next: Selection?) {
        val resumePosMs = player.currentPosition.coerceAtLeast(0L)
        val wasPlaying = player.playWhenReady
        setSelection(next)
        player.setMediaSource(media, false)
        player.seekTo(resumePosMs)
        enableAudio()
        player.prepare()
        player.playWhenReady = wasPlaying
    }

    private fun fallback(reason: String): Boolean {
        val uri = selection?.uri ?: return false
        rejected = uri
        DebugLogger.log("EXTERNAL_AUDIO_FALLBACK", "uri=$uri reason=$reason")
        restore = null
        replace(primary, null)
        onFallback(uri.toString())
        return true
    }

    fun recover(error: PlaybackException): Boolean {
        if (!merged) return false
        val exo = error as? ExoPlaybackException
        val audioRenderer = exo?.type == ExoPlaybackException.TYPE_RENDERER &&
            (exo.rendererFormat?.sampleMimeType?.startsWith("audio/") == true ||
                exo.rendererIndex in 0 until player.rendererCount && player.getRendererType(exo.rendererIndex) == C.TRACK_TYPE_AUDIO)
        val sinkFailure = error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED ||
            error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED
        val differentPositions = generateSequence<Throwable>(error) { it.cause }
            .any { it is IllegalStateException && it.message == "Children enabled at different positions." }
        return (audioRenderer || sinkFailure || exo?.type == ExoPlaybackException.TYPE_SOURCE || differentPositions) &&
            fallback(error.errorCodeName)
    }

    override fun onPlaybackStateChanged(playbackState: Int) {
        if (merged && playbackState == Player.STATE_READY) chooseExternal(player.currentTracks)
    }

    override fun onTracksChanged(tracks: Tracks) {
        if (merged) chooseExternal(tracks)
        else if (!tracks.isEmpty && restore != null) {
            val (type, value) = checkNotNull(restore)
            restore = null
            AudioTrackCatalog.select(player, type, value)
        }
    }

    private fun chooseExternal(tracks: Tracks) {
        for (group in tracks.groups) {
            if (group.type != C.TRACK_TYPE_AUDIO || !group.mediaTrackGroup.id.startsWith("1:")) continue
            val index = (0 until group.length).firstOrNull { group.isTrackSupported(it) } ?: continue
            val override = TrackSelectionOverride(group.mediaTrackGroup, index)
            val params = player.trackSelectionParameters
            if (params.overrides[group.mediaTrackGroup] != override || C.TRACK_TYPE_AUDIO in params.disabledTrackTypes) {
                player.trackSelectionParameters = AudioTrackCatalog.clearedParameters(player, C.TRACK_TYPE_AUDIO)
                    .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false).setOverrideForType(override).build()
            }
            return
        }
        if (player.playbackState == Player.STATE_READY && tracks.groups.any { it.mediaTrackGroup.id.startsWith("0:") })
            fallback("No supported external audio track")
    }

    fun close() {
        player.removeListener(this)
        sync.external = false
        sync.syncMs = 0
    }
}

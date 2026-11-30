package com.gdstream

import android.content.Context
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Timeline
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ForwardingTimeline
import androidx.media3.exoplayer.source.FilteringMediaSource
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.exoplayer.source.WrappingMediaSource
import androidx.media3.extractor.DefaultExtractorsFactory
import org.json.JSONObject
import kotlin.math.roundToLong

/** Owns the two children on the same ExoPlayer clock, including pauses, seeks and speed changes. */
internal class PlayerExternalAudio(
    private val context: Context, private val player: ExoPlayer, private val primary: MediaSource
) : androidx.media3.common.Player.Listener {
    private data class Selection(val uri: Uri, val delayUs: Long)
    private var selection: Selection? = null
    private var restore: Pair<String?, String?>? = null
    val merged get() = selection != null

    init { player.addListener(this) }

    private fun selection(value: String?): Selection {
        val spec = JSONObject(requireNotNull(value))
        val path = spec.getString("uri")
        val uri = if (path.startsWith('/')) Uri.fromFile(java.io.File(path)) else Uri.parse(path)
        require(uri.scheme in setOf("content", "file", "http", "https"))
        return Selection(uri, (spec.getDouble("delay") * 1_000_000).roundToLong())
    }

    private fun source(audio: Selection): MediaSource {
        val progressive = ProgressiveMediaSource.Factory(DefaultDataSource.Factory(context), DefaultExtractorsFactory())
            .createMediaSource(MediaItem.fromUri(audio.uri))
        val onlyAudio = FilteringMediaSource(progressive, C.TRACK_TYPE_AUDIO)
        val timed = if (audio.delayUs == 0L) onlyAudio else object : WrappingMediaSource(onlyAudio) {
            override fun onChildSourceInfoRefreshed(newTimeline: Timeline) {
                refreshSourceInfo(object : ForwardingTimeline(newTimeline) {
                    override fun getPeriod(periodIndex: Int, period: Timeline.Period, setIds: Boolean): Timeline.Period =
                        super.getPeriod(periodIndex, period, setIds).also { it.positionInWindowUs += audio.delayUs }
                })
            }
        }
        // Media3 translates child sample times AND seeks by the difference in period origins.
        return MergingMediaSource(true, false, primary, timed)
    }

    fun initial(type: String?, value: String?): MediaSource {
        if (type != "external") return primary
        val audio = selection(value)
        selection = audio
        enableAudio()
        return source(audio)
    }

    fun select(type: String?, value: String?): Boolean {
        if (type == "external") {
            val next = selection(value)
            if (selection != next) {
                val mergedSource = source(next)
                selection = next
                restore = null
                enableAudio()
                replace(mergedSource)
            } else chooseExternal(player.currentTracks)
            return true
        }
        if (!merged) return false
        selection = null
        restore = type to value
        enableAudio()
        replace(primary)
        return true
    }

    private fun enableAudio() {
        player.trackSelectionParameters = AudioTrackCatalog.clearedParameters(player, C.TRACK_TYPE_AUDIO)
            .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false).build()
    }

    private fun replace(media: MediaSource) {
        val position = player.currentPosition
        player.setMediaSource(media, position)
        player.prepare()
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
    }

    fun close() = player.removeListener(this)
}

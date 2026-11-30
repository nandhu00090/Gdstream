package com.gdstream

import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.C
import androidx.media3.common.Tracks
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.exoplayer.ExoPlayer
import com.brentvatne.common.api.Track

/** One stable catalog across FFmpeg and MediaCodec renderers; both listing and selection use it. */
internal object AudioTrackCatalog {
    private data class Entry(val group: Tracks.Group, val index: Int)
    private fun entries(tracks: Tracks, trackType: Int) = tracks.groups.filter { it.type == trackType }
        .flatMap { group -> (0 until group.length).map { Entry(group, it) } }

    private fun title(format: Format, index: Int): String? {
        val label = format.label
        if (format.containerMimeType != MimeTypes.VIDEO_MP2T ||
            !label.isNullOrBlank() && !label.equals("Unknown", true)) return label
        val codec = when (format.sampleMimeType) {
            MimeTypes.AUDIO_DTS -> "DTS"
            MimeTypes.AUDIO_DTS_HD -> "DTS-HD"
            MimeTypes.AUDIO_AC3 -> "AC-3"
            MimeTypes.AUDIO_E_AC3 -> "E-AC-3"
            MimeTypes.AUDIO_TRUEHD -> "TrueHD"
            MimeTypes.AUDIO_RAW -> "LPCM"
            MimeTypes.AUDIO_AAC -> "AAC"
            else -> ""
        }
        val name = bluRayLanguage(format.language.orEmpty()).takeUnless { it == "Unknown" } ?: "Audio ${index + 1}"
        return listOf(name, codec, audioChannelLabel(format.channelCount)).filter { it.isNotEmpty() }.joinToString(" • ")
    }

    fun list(tracks: Tracks, trackType: Int = C.TRACK_TYPE_AUDIO, hideExternal: Boolean = false): ArrayList<Track> =
        ArrayList(entries(tracks, trackType).filterNot { hideExternal && it.group.mediaTrackGroup.id.startsWith("1:") }.mapIndexed { flatIndex, entry ->
        val format = entry.group.getTrackFormat(entry.index)
        Track().apply {
            index = flatIndex
            title = if (trackType == C.TRACK_TYPE_TEXT) format.label else title(format, flatIndex)
            mimeType = format.sampleMimeType
            language = format.language
            bitrate = maxOf(0, format.bitrate)
            isSelected = entry.group.isTrackSelected(entry.index)
        }
    })

    fun clearedParameters(player: ExoPlayer, trackType: Int): androidx.media3.common.TrackSelectionParameters.Builder {
        val selector = player.trackSelector as? androidx.media3.exoplayer.trackselection.DefaultTrackSelector
        val params = (selector?.parameters ?: player.trackSelectionParameters).buildUpon().clearOverridesOfType(trackType)
        if (params is androidx.media3.exoplayer.trackselection.DefaultTrackSelector.Parameters.Builder) {
            for (renderer in 0 until player.rendererCount) if (player.getRendererType(renderer) == trackType) {
                params.setRendererDisabled(renderer, false)
                params.clearSelectionOverrides(renderer)
            }
        }
        return params
    }

    fun select(player: ExoPlayer, type: String?, value: String?, preserveDefault: Boolean = true, trackType: Int = C.TRACK_TYPE_AUDIO): Boolean {
        val tag = if (trackType == C.TRACK_TYPE_TEXT) "ISO_SUBTITLE_SELECT" else "ISO_AUDIO_SWITCH"
        // Undefined audio props must preserve the automatic choice, including after decoder recovery.
        if (type.isNullOrEmpty() || type == "default" || type == "system") {
            if (trackType != C.TRACK_TYPE_TEXT) return preserveDefault
            player.trackSelectionParameters = clearedParameters(player, trackType).setTrackTypeDisabled(trackType, false).build()
            return true
        }
        if (type == "disabled") {
            player.trackSelectionParameters = clearedParameters(player, trackType).setTrackTypeDisabled(trackType, true).build()
            DebugLogger.log(tag, "off")
            return true
        }

        val current = entries(player.currentTracks, trackType)
        val entry = when (type) {
            "index" -> value?.toIntOrNull()?.let(current::getOrNull)
            "title" -> current.withIndex().firstOrNull { (i, item) ->
                val format = item.group.getTrackFormat(item.index)
                (if (trackType == C.TRACK_TYPE_TEXT) format.label else title(format, i)) == value
            }?.value
            "language" -> current.firstOrNull { it.group.getTrackFormat(it.index).language == value }
            else -> null
        }
        if (entry == null || entry.index !in 0 until entry.group.mediaTrackGroup.length) {
            DebugLogger.log(tag, "Ignoring stale selection type=$type value=$value tracks=${current.size}")
            return true
        }
        val format = entry.group.getTrackFormat(entry.index)
        if (!entry.group.isTrackSupported(entry.index)) {
            DebugLogger.log(tag, "Unsupported id=${format.id} mime=${format.sampleMimeType}, retaining current track")
            return true
        }
        player.trackSelectionParameters = clearedParameters(player, trackType).setTrackTypeDisabled(trackType, false)
            .setOverrideForType(TrackSelectionOverride(entry.group.mediaTrackGroup, entry.index)).build()
        if (preserveDefault && player.playerError != null) player.prepare()
        DebugLogger.log(tag, "id=${format.id} mime=${format.sampleMimeType} group=${entry.group.mediaTrackGroup.id} track=${entry.index}")
        return true
    }
}

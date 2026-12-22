package com.gdstream

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRouting
import android.media.AudioTrack
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.media3.common.AudioAttributes
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.ChannelMixingAudioProcessor
import androidx.media3.common.audio.ChannelMixingMatrix
import androidx.media3.exoplayer.audio.AudioOffloadSupport
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.DefaultAudioTrackBufferSizeProvider
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer

internal object PcmOutput {
    // The volume processor also requires PCM on HDMI. Never advertise a compressed bypass.
    fun accepts(mime: String?) = mime == MimeTypes.AUDIO_RAW

    fun bluetooth(type: Int) = when (type) {
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER,
        AudioDeviceInfo.TYPE_BLE_BROADCAST, AudioDeviceInfo.TYPE_HEARING_AID -> true
        else -> false
    }

    fun needsStereo(channels: Int, type: Int, pcmCounts: IntArray) =
        channels > 2 && (bluetooth(type) || channels !in pcmCounts)

    fun matrix(channels: Int, stereo: Boolean): ChannelMixingMatrix {
        if (!stereo || channels <= 2) return ChannelMixingMatrix.createForConstantGain(channels, channels)

        // Android PCM order: FL FR FC LFE BL BR SL SR. Lo/Ro with -3 dB center
        // and surrounds. Split surround power across back and side pairs on 7.1.
        // Fold bass at -10 dB and normalize each output for coherent full-scale peaks.
        val weights = FloatArray(channels * 2)
        fun pair(i: Int, level: Float) {
            weights[2 * i] = level
            weights[2 * (i + 1) + 1] = level
        }
        fun center(i: Int, level: Float) {
            weights[2 * i] = level
            weights[2 * i + 1] = level
        }
        pair(0, 1f)
        if (channels != 4) center(2, 0.70710677f)
        when (channels) {
            4 -> pair(2, 0.70710677f) // quad
            5 -> pair(3, 0.70710677f) // 5.0
            3 -> Unit
            else -> {
                center(3, 0.31622776f)
                pair(4, if (channels >= 8) 0.5f else 0.70710677f)
                if (channels == 7) center(6, 0.5f)
                for (i in 6 until channels - 1 step 2) pair(i, 0.5f)
                if (channels > 8 && channels % 2 != 0) center(channels - 1, 0.5f)
            }
        }
        val peak = (0 until channels).sumOf { weights[it * 2].toDouble() }.toFloat()
        return ChannelMixingMatrix(channels, 2, weights).scaleBy(1f / peak)
    }
}

internal interface PcmRoute {
    val changed: Boolean
    fun stereo(channels: Int, attributes: AudioAttributes?): Boolean
    fun detach()
}

/** Owns only a routing listener. Media3 retains ownership of every AudioTrack. */
internal class OnyxAudioRoute(private val context: Context) : PcmRoute, AudioRouting.OnRoutingChangedListener {
    private var track: AudioRouting? = null
    override var changed = false
        private set

    val provider = DefaultAudioSink.AudioTrackProvider { config, attributes, sessionId, ctx ->
        DefaultAudioSink.AudioTrackProvider.DEFAULT.getAudioTrack(config, attributes, sessionId, ctx).also {
            detach()
            track = it
            // Media3 constructs the track on the playback looper. A new track
            // may not be routed until play(), so leave the current matrix in
            // place until Android reports a concrete output.
            changed = false
            it.addOnRoutingChangedListener(this, Handler(checkNotNull(Looper.myLooper())))
        }
    }

    override fun onRoutingChanged(router: AudioRouting) {
        if (router === track) changed = true
    }

    override fun detach() {
        track?.removeOnRoutingChangedListener(this)
        track = null
        changed = true
    }

    private fun outputs(attributes: AudioAttributes): List<AudioDeviceInfo> {
        track?.routedDevice?.let { return listOf(it) }
        val manager = context.getSystemService(AudioManager::class.java) ?: return emptyList()
        if (Build.VERSION.SDK_INT >= 33) {
            val devices = manager.getAudioDevicesForAttributes(attributes.audioAttributesV21.audioAttributes)
            if (devices.isNotEmpty()) return devices
        }
        // Before playback older Android versions expose connected devices only.
        // When ambiguous start in stereo, then use the actual routed device.
        return manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()
    }

    private fun pcmCounts(device: AudioDeviceInfo): IntArray {
        if (Build.VERSION.SDK_INT >= 31) {
            // A compressed HDMI profile advertising eight channels does not imply 8ch PCM.
            return device.audioProfiles.filter { it.format == AudioFormat.ENCODING_PCM_16BIT }
                .flatMap { (it.channelMasks + it.channelIndexMasks).map(Integer::bitCount) }.toIntArray()
        }
        return if (AudioFormat.ENCODING_PCM_16BIT in device.encodings) device.channelCounts else intArrayOf()
    }

    override fun stereo(channels: Int, attributes: AudioAttributes?): Boolean {
        changed = false
        if (channels <= 2) return false
        return try {
            val devices = outputs(attributes ?: AudioAttributes.DEFAULT)
            devices.isEmpty() || devices.any { PcmOutput.needsStereo(channels, it.type, pcmCounts(it)) }
        } catch (_: RuntimeException) {
            // Route may disappear between device enumeration and capability lookup.
            true
        }
    }
}

/** Each sink gets its own selector. Media3 sizes the final PCM frames after mixing,
 * but the cost of decoding a lossless 7.1 stream is unchanged by a stereo route. */
internal class PcmBufferPolicy : DefaultAudioSink.AudioTrackBufferSizeProvider {
    companion object {
        const val SURROUND_MIN_US = 1_500_000
        const val SURROUND_MAX_US = 2_000_000
        fun lossless(mime: String?) = mime == MimeTypes.AUDIO_TRUEHD || mime == MimeTypes.AUDIO_DTS_HD
        fun needsHeadroom(channels: Int, source: Any?) = channels > 2 || lossless(source as? String)
    }

    private val normal = DefaultAudioTrackBufferSizeProvider.Builder()
        .setMinPcmBufferDurationUs(OnyxGainAudioProcessor.PCM_MIN_US)
        .setMaxPcmBufferDurationUs(OnyxGainAudioProcessor.PCM_MAX_US)
        .build()
    private val surround = DefaultAudioTrackBufferSizeProvider.Builder()
        .setMinPcmBufferDurationUs(SURROUND_MIN_US)
        .setMaxPcmBufferDurationUs(SURROUND_MAX_US)
        .setPcmBufferMultiplicationFactor(8)
        .build()
    private var provider = normal

    fun select(channels: Int, source: Any?) {
        provider = if (needsHeadroom(channels, source)) surround else normal
    }

    override fun getBufferSizeInBytes(minBufferSizeInBytes: Int, encoding: Int, outputMode: Int,
        pcmFrameSize: Int, sampleRate: Int, bitrate: Int, maxAudioTrackPlaybackSpeed: Double): Int =
        provider.getBufferSizeInBytes(minBufferSizeInBytes, encoding, outputMode, pcmFrameSize,
            sampleRate, bitrate, maxAudioTrackPlaybackSpeed)
}

internal class OnyxPcmSink(
    sink: AudioSink,
    private val route: PcmRoute,
    private val mixer: ChannelMixingAudioProcessor,
    private val buffers: PcmBufferPolicy = PcmBufferPolicy()
) : ForwardingAudioSink(sink) {
    private var input: Format? = null
    private var mapping: IntArray? = null
    private var bufferSize = 0
    private var stereo = false

    override fun getFormatSupport(format: Format) = if (PcmOutput.accepts(format.sampleMimeType))
        super.getFormatSupport(format) else AudioSink.SINK_FORMAT_UNSUPPORTED
    override fun supportsFormat(format: Format) = getFormatSupport(format) != AudioSink.SINK_FORMAT_UNSUPPORTED
    override fun getFormatOffloadSupport(format: Format) = AudioOffloadSupport.DEFAULT_UNSUPPORTED
    override fun setOffloadMode(offloadMode: Int) {
        if (Build.VERSION.SDK_INT >= 29) super.setOffloadMode(AudioSink.OFFLOAD_MODE_DISABLED)
    }

    override fun configure(inputFormat: Format, specifiedBufferSize: Int, outputChannels: IntArray?) {
        buffers.select(inputFormat.channelCount, inputFormat.customData)
        val channels = outputChannels?.size ?: inputFormat.channelCount
        stereo = route.stereo(channels, audioAttributes)
        mixer.putChannelMixingMatrix(PcmOutput.matrix(channels, stereo))
        super.configure(inputFormat, specifiedBufferSize, outputChannels)
        input = inputFormat
        mapping = outputChannels
        bufferSize = specifiedBufferSize
    }

    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean {
        val format = input
        if (route.changed && format != null) {
            val channels = mapping?.size ?: format.channelCount
            val next = route.stereo(channels, audioAttributes)
            if (next != stereo) {
                // Playback thread only. Do not drain an old multichannel track into a
                // stereo sink: a stalled playback head may never finish draining it.
                route.detach()
                super.flush()
                try {
                    mixer.putChannelMixingMatrix(PcmOutput.matrix(channels, next))
                    super.configure(format, bufferSize, mapping)
                    stereo = next
                } catch (error: AudioSink.ConfigurationException) {
                    throw AudioSink.WriteException(AudioTrack.ERROR_BAD_VALUE, format, true).apply { initCause(error) }
                }
            }
        }
        return super.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
    }

    override fun flush() {
        route.detach()
        super.flush()
    }

    override fun reset() {
        route.detach()
        input = null
        mapping = null
        super.reset()
    }

    override fun release() {
        route.detach()
        super.release()
    }
}

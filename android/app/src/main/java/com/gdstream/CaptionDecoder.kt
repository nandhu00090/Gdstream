package com.gdstream

import android.media.MediaCodec
import android.media.MediaFormat
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.MediaFormatUtil
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Synchronous codec, confined to the caption thread. Never configure a playback sink. */
internal class CaptionDecoder(
    private val cancelled: () -> Boolean,
    private val consume: (ByteBuffer, Long, Int, Int, Boolean, Int) -> Unit
) : AutoCloseable {
    private var codec: MediaCodec? = null
    private val info = MediaCodec.BufferInfo()
    private var current: Format? = null
    private var rate = 0
    private var channels = 0
    private var mask = 0
    private var encoding = C.ENCODING_PCM_16BIT
    private var eos = false

    fun send(packet: CaptionPacket) {
        val format = packet.format
        if (format != current) {
            finish()
            if (cancelled()) return
            current = format
            rate = format.sampleRate
            channels = format.channelCount
            mask = 0
            encoding = format.pcmEncoding
            val mime = requireNotNull(format.sampleMimeType)
            if (mime != MimeTypes.AUDIO_RAW) {
                val decoder = MediaCodec.createDecoderByType(mime)
                codec = decoder
                val config = MediaFormatUtil.createMediaFormatFromFormat(format)
                config.setInteger(MediaFormat.KEY_PRIORITY, 1)
                decoder.configure(config, null, null, 0)
                decoder.start()
                encoding = C.ENCODING_PCM_16BIT
                eos = false
            }
        }
        val decoder = codec
        if (decoder == null) pcm(ByteBuffer.wrap(packet.bytes), packet.ptsUs)
        else {
            queue(decoder, packet)
            drain()
        }
    }

    private fun pcm(bytes: ByteBuffer, ptsUs: Long) {
        check(encoding == C.ENCODING_PCM_16BIT || encoding == C.ENCODING_PCM_FLOAT)
        consume(bytes.order(ByteOrder.nativeOrder()), ptsUs, rate, channels, encoding == C.ENCODING_PCM_FLOAT, mask)
    }

    private fun queue(decoder: MediaCodec, packet: CaptionPacket?) {
        var stalls = 0
        while (!cancelled()) {
            val index = decoder.dequeueInputBuffer(2000)
            if (index >= 0) {
                if (packet == null) decoder.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                else {
                    checkNotNull(decoder.getInputBuffer(index)).put(packet.bytes)
                    decoder.queueInputBuffer(index, 0, packet.bytes.size, packet.ptsUs, 0)
                }
                return
            }
            if (receive(decoder, 2000)) stalls = 0 else check(++stalls < 250)
        }
    }

    private fun receive(decoder: MediaCodec, waitUs: Long): Boolean {
        val index = decoder.dequeueOutputBuffer(info, waitUs)
        if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
            val output = decoder.outputFormat
            rate = output.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            channels = output.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            mask = if (output.containsKey(MediaFormat.KEY_CHANNEL_MASK)) output.getInteger(MediaFormat.KEY_CHANNEL_MASK) else 0
            encoding = if (output.containsKey(MediaFormat.KEY_PCM_ENCODING))
                output.getInteger(MediaFormat.KEY_PCM_ENCODING) else C.ENCODING_PCM_16BIT
        } else if (index >= 0) {
            try {
                if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                    val bytes = checkNotNull(decoder.getOutputBuffer(index))
                    bytes.position(info.offset)
                    bytes.limit(info.offset + info.size)
                    pcm(bytes, info.presentationTimeUs)
                }
                eos = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
            } finally {
                decoder.releaseOutputBuffer(index, false)
            }
        }
        return index != MediaCodec.INFO_TRY_AGAIN_LATER
    }

    fun drain() {
        val decoder = codec ?: return
        while (!cancelled() && !eos && receive(decoder, 0)) continue
    }

    fun finish() {
        val decoder = codec ?: return
        queue(decoder, null)
        var stalls = 0
        while (!cancelled() && !eos) {
            if (receive(decoder, 5000)) stalls = 0 else check(++stalls < 200)
        }
        close()
    }

    override fun close() {
        val decoder = codec
        codec = null
        decoder?.release()
    }
}

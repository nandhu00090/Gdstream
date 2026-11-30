package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.BaseAudioProcessor
import java.nio.ByteBuffer

/** Delay or advance external PCM on the output clock, without moving either media period.
 * The existing sink decodes to 16-bit PCM. Positive changes insert silence, negative ones
 * consume samples. Apply only the difference on a live adjustment and the full offset after a seek. */
internal class ExternalAudioSyncProcessor : BaseAudioProcessor() {
    @Volatile internal var external = false
    @Volatile internal var syncMs = 0L
    private var appliedFrames = 0L

    override fun onConfigure(input: AudioFormat): AudioFormat =
        if (external && input.encoding == C.ENCODING_PCM_16BIT) input else AudioFormat.NOT_SET

    override fun onFlush() { appliedFrames = 0 }

    override fun queueInput(input: ByteBuffer) {
        val frameBytes = inputAudioFormat.bytesPerFrame
        val delta = syncMs * inputAudioFormat.sampleRate / 1000 - appliedFrames
        if (delta > 0) {
            val frames = minOf(delta, (32768 / frameBytes).toLong()).toInt()
            val output = replaceOutputBuffer(frames * frameBytes)
            output.limit(frames * frameBytes)
            // Output buffers are reused and may still contain samples from the previous call.
            while (output.remaining() >= 8) output.putLong(0)
            while (output.hasRemaining()) output.put(0)
            output.flip()
            appliedFrames += frames
        } else {
            val skip = minOf(-delta, (input.remaining() / frameBytes).toLong()).toInt()
            appliedFrames -= skip
            input.position(input.position() + skip * frameBytes)
            if (input.hasRemaining()) replaceOutputBuffer(input.remaining()).put(input).flip()
        }
    }
}

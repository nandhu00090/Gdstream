package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.exoplayer.source.SampleQueue
import androidx.media3.exoplayer.upstream.DefaultAllocator
import java.util.concurrent.ArrayBlockingQueue
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class CaptionBufferTest {
    @Test fun bufferedSeekAndBackpressureLeaveMedia3CursorAndBytesIntact() {
        val queue = SampleQueue.createWithoutDrm(DefaultAllocator(true, 4))
        val format = Format.Builder().setSampleMimeType(MimeTypes.AUDIO_AAC)
            .setChannelCount(2).setSampleRate(48000).build()
        queue.format(format)
        val bytes = ByteArray(18) { it.toByte() }
        queue.sampleData(ParsableByteArray(bytes), bytes.size)
        queue.sampleMetadata(0, C.BUFFER_FLAG_KEY_FRAME, 6, 12, null)
        queue.sampleMetadata(15_000_000, C.BUFFER_FLAG_KEY_FRAME, 6, 6, null)
        queue.format(format.buildUpon().setSampleRate(44100).build())
        queue.sampleMetadata(31_000_000, C.BUFFER_FLAG_KEY_FRAME, 6, 0, null)
        queue.skip(1)
        val out = ArrayBlockingQueue<CaptionPacket>(1)
        val reader = CaptionQueueReader(queue)
        reader.copy(0, 1000, out)
        reader.copy(0, 1000, out)
        assertArrayEquals(bytes.copyOfRange(0, 6), out.remove().bytes)
        reader.copy(0, 1000, out)
        val ahead = out.remove()
        assertEquals(15_001_000L, ahead.ptsUs)
        assertArrayEquals(bytes.copyOfRange(6, 12), ahead.bytes)
        assertEquals(48000, ahead.format.sampleRate)
        reader.copy(0, 1000, out)
        assertTrue(out.isEmpty())
        reader.copy(2_000_000, 1000, out)
        assertEquals(44100, out.remove().format.sampleRate)
        assertEquals(1, queue.readIndex)
        assertEquals(3, queue.writeIndex)
        queue.discardToRead()
        CaptionQueueReader(queue).copy(15_000_000, 1000, out)
        assertArrayEquals(ahead.bytes, out.remove().bytes)
        assertEquals(1, queue.readIndex)
        queue.release()
    }

    @Test fun attachingAtPlaybackPositionIncludesFourHundredMsOfRetainedAudio() {
        val queue = SampleQueue.createWithoutDrm(DefaultAllocator(true, 32))
        queue.format(Format.Builder().setSampleMimeType(MimeTypes.AUDIO_AAC).build())
        for (pts in listOf(560_000L, 600_000L, 960_000L, 1_000_000L)) {
            queue.sampleData(ParsableByteArray(byteArrayOf(1)), 1)
            queue.sampleMetadata(pts, C.BUFFER_FLAG_KEY_FRAME, 1, 0, null)
        }
        val out = ArrayBlockingQueue<CaptionPacket>(4)
        CaptionQueueReader(queue).copy(1_000_000L, 0L, out)
        assertEquals(listOf(600_000L, 960_000L, 1_000_000L), out.map { it.ptsUs })
        assertEquals(0, queue.readIndex)
        queue.release()
    }

    @Test fun playbackCatchingUpDoesNotSkipRetainedPacketsUnderBackpressure() {
        val queue = SampleQueue.createWithoutDrm(DefaultAllocator(true, 32))
        queue.format(Format.Builder().setSampleMimeType(MimeTypes.AUDIO_AAC).build())
        for (i in 0..2) {
            queue.sampleData(ParsableByteArray(byteArrayOf(i.toByte())), 1)
            queue.sampleMetadata(i * 40_000L, C.BUFFER_FLAG_KEY_FRAME, 1, 0, null)
        }
        val reader = CaptionQueueReader(queue)
        val out = ArrayBlockingQueue<CaptionPacket>(1)
        reader.copy(0, 0, out)
        assertEquals(0L, out.remove().ptsUs)
        reader.copy(500_000, 0, out)
        assertEquals(40_000L, out.remove().ptsUs)
        reader.copy(540_000, 0, out)
        assertEquals(80_000L, out.remove().ptsUs)
        assertEquals(0, queue.readIndex)
        queue.release()
    }

    @Test fun selectedProgressiveTrackOwnsTheQueue() {
        val periodClass = Class.forName("androidx.media3.exoplayer.source.ProgressiveMediaPeriod")
        val constructor = periodClass.declaredConstructors.single().apply { isAccessible = true }
        val args: List<Any?> = constructor.parameterTypes.map {
            when (it) {
                Long::class.java -> 0L
                Int::class.java -> 0.toInt()
                else -> null
            }
        }
        val period = constructor.newInstance(*args.toTypedArray())
        val queues = Array(2) { index ->
            SampleQueue.createWithoutDrm(DefaultAllocator(true, 32)).apply {
                format(Format.Builder().setSampleMimeType(MimeTypes.AUDIO_AAC).setLanguage("en").build())
                sampleData(ParsableByteArray(byteArrayOf(index.toByte())), 1)
                sampleMetadata(1_000_000, C.BUFFER_FLAG_KEY_FRAME, 1, 0, null)
            }
        }
        periodClass.getDeclaredField("sampleQueues").apply { isAccessible = true }.set(period, queues)
        val stream = periodClass.declaredClasses.single { it.simpleName == "SampleStreamImpl" }
            .declaredConstructors.single().apply { isAccessible = true }
        val out = ArrayBlockingQueue<CaptionPacket>(4)
        for (track in listOf(1, 0)) {
            val reader = checkNotNull(CaptionQueueReader.open(stream.newInstance(period, track)))
            reader.copy(0, 0, out)
            assertArrayEquals(byteArrayOf(track.toByte()), out.remove().bytes)
        }
        queues.forEach { it.release() }
    }

    @Test fun codecPropagatesPresentationTimeAndDrainsEndOfStream() {
        // Robolectric's codec copies input to output. Exercise buffer ownership,
        // output format negotiation and EOS without a device codec dependency.
        val format = Format.Builder().setSampleMimeType(MimeTypes.AUDIO_AAC)
            .setSampleRate(48000).setChannelCount(2).build()
        val stamps = mutableListOf<Long>()
        CaptionDecoder({ false }) { bytes, ptsUs, rate, channels, floating, _ ->
            assertEquals(48000, rate)
            assertEquals(2, channels)
            assertFalse(floating)
            assertEquals(8, bytes.remaining())
            stamps.add(ptsUs)
        }.use { decoder ->
            decoder.send(CaptionPacket(format, 53_000_000L, ByteArray(8)))
            decoder.send(CaptionPacket(format, 53_020_000L, ByteArray(8)))
            decoder.finish()
        }
        assertEquals(listOf(53_000_000L, 53_020_000L), stamps)
    }
}

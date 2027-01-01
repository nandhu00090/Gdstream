package com.gdstream

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InterruptedIOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.GZIPOutputStream
import org.junit.Assert.*
import org.junit.Test

class LiveCaptionsTest {
    @Test fun resolvesCompatibleSharedModelsAndSkipsHelpers() {
        val url = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/"
        val packs = resolvePacks("""[
            {"languages":["silero-vad"],"version":10,"model":"${url}silero_vad.onnx.gz"},
            {"languages":["tinypar"],"version":10,"model":"${url}tinypar.tpar.gz"},
            {"languages":["en","ru","sr_Latn"],"version":9,"model":"${url}shared.tzf.gz"},
            {"languages":["en"],"version":10,"model":"${url}new.tzf.gz"},
            {"languages":["EN"],"version":10,"model":"${url}tie.tzf.gz"},
            {"languages":["ru"],"version":11,"model":"${url}future.tzf.gz"},
            {"languages":["de"],"version":10,"model":"https://example.com/de.tzf.gz"}
        ]""", 10)
        assertEquals(setOf("en", "ru", "sr-latn", VAD), packs.keys)
        assertEquals("${url}new.tzf.gz", packs.getValue("en").url)
        assertEquals(packs["sr-latn"], packs["ru"])
    }

    @Test fun unpackValidatesGzipAndCancellation() {
        val bytes = ByteArrayOutputStream().also {
            GZIPOutputStream(it).use { gzip -> gzip.write("test".toByteArray()) }
        }.toByteArray()
        val file = File.createTempFile("test", ".part")
        try {
            unpack(ByteArrayInputStream(bytes), file, CaptionDownload())
            assertEquals("test", file.readText())
            assertThrows(InterruptedIOException::class.java) {
                unpack(ByteArrayInputStream(bytes), file, CaptionDownload().apply { cancel() })
            }
            assertThrows(java.io.IOException::class.java) {
                unpack(ByteArrayInputStream(bytes.copyOf(bytes.size - 3)), file, CaptionDownload())
            }
        } finally { file.delete() }
    }

    @Test fun overflowDropsOldEpochAndNeverConsumesPlaybackInput() {
        val ring = CaptionPcm(3)
        val input = ByteBuffer.allocateDirect(32).apply { position(4); limit(24) }
        repeat(3) { ring.offer(input, 48000, 2, false) }
        assertEquals(4, input.position())
        assertEquals(24, input.limit())
        assertEquals(1, ring.epoch.get())
        repeat(2) { assertTrue(ring.consume { fail("old audio") }) }
        ring.offer(input, 48000, 2, false)
        ring.epoch.incrementAndGet()
        assertTrue(ring.consume { fail("pre-seek audio") })
        ring.offer(input, 48000, 2, false)
        assertTrue(ring.consume { assertEquals(20, it.bytes.remaining()) })
        assertFalse(ring.consume {})
    }

    @Test fun sampleRateAndChannelConversionCarriesFractionalPhaseAcrossBuffers() {
        for (rate in listOf(8000, 16000, 44100, 48000, 96000)) for (floating in listOf(false, true)) {
            val ring = CaptionPcm()
            var samples = 0
            val converter = CaptionResampler { frame, n ->
                samples += n
                for (i in 0 until n) assertEquals(.25f, frame[i], .00001f)
            }
            var left = rate
            while (left > 0) {
                val count = minOf(701, left)
                val input = ByteBuffer.allocateDirect(count * 8).order(ByteOrder.nativeOrder())
                repeat(count) {
                    if (floating) input.putFloat(.75f).putFloat(-.25f)
                    else input.putShort(24576).putShort(-8192)
                }
                input.flip()
                ring.offer(input, rate, 2, floating)
                assertTrue(ring.consume(converter::accept))
                left -= count
            }
            converter.drain()
            assertEquals(16000, samples)
        }
    }
}

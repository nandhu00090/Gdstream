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

    @Test fun onlyCommitsReachPlaybackAndEachUsesTheFirstDecodedPts() {
        val json = """[
            {"type":"partial","open":[{"text":"podcast?"}]},
            {"type":"commit","words":[{"text":"Hi.","start":0.24,"end":0.92}]},
            {"type":"commit","words":[{"text":"好","start":1,"end":1.20},
                {"text":"的","join":true,"start":1.20,"end":1.44}]},
            {"type":"eou"},{"type":"partial","tail":[{"text":"Bht"}]}]"""
        assertTrue(finalCues("""[{"type":"partial"},{"type":"replace"}]""", 0).isEmpty())
        val cues = finalCues(json, 70_000_500)
        assertEquals(listOf(CaptionCue(70241, 70921, "Hi."), CaptionCue(71001, 71441, "好的")), cues)
        val clock = CaptionTimeline()
        clock.add(cues)
        assertNull(clock.at(70240))
        assertEquals(cues.first(), clock.at(70241))
        assertEquals(cues.first(), clock.at(70241))
        assertNull(clock.at(70921))
        assertEquals(71001L, clock.nextBoundaryMs(70921))
        assertEquals(cues.last(), clock.at(71440))
        assertNull(clock.at(71441))
        clock.add(cues)
        assertNull(clock.at(71450))
    }

    @Test fun longFinalUsesWholeWordsAndProportionalContiguousPages() {
        val words = "one two six ten cat dog".split(" ").mapIndexed { i, word ->
            """{"text":"$word","start":$i,"end":${i+1}}"""
        }
        val cues = finalCues("""[{"type":"commit","words":[${words.joinToString()}]}]""", 100000, 7)
        assertEquals(listOf("one two\nsix ten", "cat dog"), cues.map { it.text })
        assertEquals(100L, cues.first().startMs)
        assertEquals(4190L, cues.first().endMs)
        assertEquals(cues.first().endMs, cues.last().startMs)
        assertEquals(6100L, cues.last().endMs)
        val timeline = CaptionTimeline()
        timeline.add(cues)
        assertEquals(cues.last(), timeline.at(4190))
    }

    @Test fun sentenceBoundariesAndPausesStaySeparateEvenInOneCommit() {
        val cues = finalCues("""[{"type":"commit","words":[
            {"text":"Dr.","start":0,"end":0.3},{"text":"West!","start":0.4,"end":1},
            {"text":"Wait","start":1,"end":1.5},{"text":"Wait","start":3,"end":4}]}]""", 0)
        assertEquals(listOf("Dr. West!", "Wait", "Wait"), cues.map { it.text })
        val fallback = CaptionTimeline()
        fallback.add(cues, 10000L)
        assertEquals("Dr. West!", fallback.at(10000)?.text)
        assertEquals("Wait", fallback.at(11200)?.text)
        assertNull(fallback.at(13600))
    }
}

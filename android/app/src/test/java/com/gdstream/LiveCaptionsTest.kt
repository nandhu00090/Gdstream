package com.gdstream

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InterruptedIOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.GZIPOutputStream
import kotlin.math.*
import org.junit.Assert.*
import org.junit.Test
import okhttp3.ResponseBody.Companion.toResponseBody

class LiveCaptionsTest {
    @Test fun voiceWindowWaitsForSpeechAndRestartsSilenceOnNewVoice() {
        val window = VoiceWindow()
        repeat(50) { assertFalse(window.advance(640, 0L)) }
        assertFalse(window.heard)
        val onset = window.samples.toLong()
        repeat(20) { assertFalse(window.advance(640, onset)) }
        assertTrue(window.heard)
        val again = window.samples.toLong()
        repeat(24) { assertFalse(window.advance(640, again)) }
        assertTrue(window.advance(640, again))
        val silent = VoiceWindow()
        repeat(299) { assertFalse(silent.advance(640, 0)) }
        assertTrue(silent.advance(640, 0))
    }

    @Test fun voiceBiasKeepsOnlyWholeUniqueUtf8TitlesAndFinalWords() {
        val name = "𠮷".repeat(1022)
        val hints = voiceContext("A\na\n$name\nதமிழ்\nHello")
        assertEquals("A\n$name\nHello", String(hints.names))
        assertEquals(4096, hints.names.size)
        assertEquals(3, hints.terms)
        val result = StringBuilder()
        result.appendVoice("""[{"type":"partial"},{"type":"commit","words":[{"text":"play"}]}]""".toByteArray())
        result.appendVoice("""[{"type":"commit","words":[{"text":"Leo"},{"text":".","join":true}]}]""".toByteArray())
        assertEquals("play Leo.", result.toString())
    }

    @Test fun micBorrowsWeightsUnderLockButNeverResetsOrFreesPlaybackSession() {
        val calls = mutableListOf<String>()
        lateinit var engine: CaptionEngine
        val api = object : CaptionNative {
            override fun load(pack: String, vad: String): Long { calls += "load"; return 1 }
            override fun start(models: Long, code: String, roles: ByteArray?, cast: ByteArray, titles: ByteArray): Long {
                assertTrue(Thread.holdsLock(engine))
                calls += "start " + String(titles)
                return if (titles.isEmpty()) 2 else 3
            }
            override fun stop(session: Long) { calls += "stop $session" }
            override fun free(models: Long) { assertTrue(Thread.holdsLock(engine)); calls += "free" }
        }
        engine = CaptionEngine { api }
        val files = CaptionSelection("en", File("pack"), File("vad"), "en")
        val hints = CaptionContext()
        assertEquals(2L, engine.acquire(files, hints))
        assertThrows(UnsatisfiedLinkError::class.java) {
            engine.withVoice(files, voiceContext("Leo")) {
                assertEquals(3L, it)
                assertFalse(Thread.holdsLock(engine))
                throw UnsatisfiedLinkError()
            }
        }
        assertEquals(2L, engine.acquire(files, hints))
        engine.close()
        assertEquals(listOf("load", "start ", "start Leo", "stop 3", "stop 2", "free"), calls)
    }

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

    @Test fun standaloneEnglishHandlesRegionalAndGenericTagsWithoutReplacingRussian() {
        val url = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/"
        val json = """[
            {"languages":["silero-vad"],"version":10,"model":"${url}silero_vad.onnx.gz"},
            {"languages":["en-US","en-GB","en-CA","en-AU"],"version":11,"model":"${url}en.tzf.gz"},
            {"languages":["en","ru","uk"],"version":10,"model":"${url}en-ru-uk.tzf.gz"}
        ]"""
        val legacy = resolvePacks(json, 10)
        val current = resolvePacks(json, 11)
        assertEquals(legacy["en"], current["ru"])
        assertEquals(legacy["uk"], current["uk"])
        assertEquals("en@v11", current.getValue("en").id)
        assertEquals(current["en-gb"], current["en"])
        assertEquals(current["en-us"], current["en"])
        val dir = java.nio.file.Files.createTempDirectory("captions").toFile()
        try {
            val shared = legacy.getValue("en")
            val target = shared.file(dir)
            target.writeText("test")
            val task = CaptionDownload()
            val models = CaptionModels(dir, { json })
            assertNotEquals(target, current.getValue("en").file(dir))
            assertFalse(shared.verify(target, task))
            assertFalse(File(target.path + ".json").exists())
            shared.record(target, "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08")
            assertTrue(shared.verify(target, task))
            val info = org.json.JSONObject(File(target.path + ".json").readText())
            assertEquals(shared.url, info.getString("url"))
            assertEquals(10, info.getInt("version"))
            assertEquals("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", info.getString("sha256"))
            assertFalse(current.getValue("en").verify(target, task))
            target.writeText("oops")
            assertFalse(shared.verify(target, task))
            models.clear()
            assertTrue(dir.listFiles()!!.isEmpty())
        } finally { dir.deleteRecursively() }
    }

    @Test fun compatibleVariantsWinEvenWhenTheSharedPackIsListedFirst() {
        val base = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/"
        val rows = resolvePacks("""[
            {"languages":["silero-vad"],"version":10,"model":"${base}silero_vad.onnx.gz"},
            {"languages":["en","ru","uk"],"version":10,"model":"${base}shared.tzf.gz"},
            {"languages":["en-GB","en-US"],"version":10,"model":"${base}standalone.tzf.gz"},
            {"languages":["de"],"version":11,"model":"http://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/de.tzf.gz"},
            {"languages":["fr"],"version":11,"model":"${base}../fr.tzf.gz"},
            {"languages":["en"],"version":12,"model":"${base}future.tzf.gz"}
        ]""", 11)
        assertEquals("${base}standalone.tzf.gz", rows.getValue("en").url)
        assertEquals(rows["en"], rows["en-gb"])
        assertEquals(rows["ru"], rows["uk"])
        assertFalse("de" in rows || "fr" in rows)
    }

    @Test fun refreshDetectsReplacedWeightsOn304AndCommitsOnlyVerifiedPairs() {
        val dir = java.nio.file.Files.createTempDirectory("caption-upgrade").toFile()
        val base = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/"
        var now = 1_000_000_000L
        var name = "fr.tzf.gz"
        var languages = """["fr","de"]"""
        var mode = "online"
        fun gzip(text: String) = ByteArrayOutputStream().also {
            GZIPOutputStream(it).use { stream -> stream.write(text.toByteArray()) }
        }.toByteArray()
        var weights = gzip("first")
        var detector = gzip("silero1")
        val requests = mutableListOf<String>()
        fun manifest() = """[
            {"languages":["silero-vad"],"version":10,"model":"${base}vad.onnx.gz"},
            {"languages":$languages,"version":10,"model":"$base$name"}
        ]"""
        fun entry(file: String, data: ByteArray): String {
            val sha = java.security.MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }
            return """{"path":"models/$file","lfs":{"oid":"$sha","size":${data.size}}}"""
        }
        val http = okhttp3.OkHttpClient.Builder().addInterceptor { chain ->
            val req = chain.request()
            val path = req.url.pathSegments.last()
            requests.add(path)
            if (mode == "offline") throw java.io.IOException("offline")
            val unchanged = path == "models.json" && req.header("If-None-Match") == "\"$name\""
            val data = when (path) {
                "models.json" -> when {
                    unchanged -> ""
                    mode == "broken" -> "[]"
                    else -> manifest()
                }.toByteArray()
                "models" -> """[${entry(name, weights)},${entry("vad.onnx.gz", detector)}]""".toByteArray()
                name -> if (mode == "wrongHash") gzip("other") else weights
                "vad.onnx.gz" -> if (mode == "short") detector.copyOf(4) else detector
                else -> error("unexpected request")
            }
            okhttp3.Response.Builder().request(req).protocol(okhttp3.Protocol.HTTP_1_1)
                .code(if (unchanged) 304 else 200).message("OK").header("ETag", "\"$name\"")
                .body(data.toResponseBody()).build()
        }.build()
        fun manager() = CaptionModels(dir, { manifest() }, { 11 }, { now },
            { check(mode != "invalid") }, http)
        val task = CaptionDownload()
        try {
            var models = manager()
            mode = "offline"
            assertTrue("fr" in models.list(false, task)) // bundled fallback only
            assertFalse(models.ready("fr"))
            mode = "online"
            models.list(true, task)
            models.install("fr", task) { _, _ -> }
            val first = models.selection("fr")
            assertEquals("first", first.model.readText())
            assertTrue(models.ready("de"))
            assertFalse(models.updating("fr"))
            requests.clear()
            models = manager()
            models.list(false, task)
            assertTrue(requests.isEmpty())
            now += 12 * 60 * 60_000L
            // A cold voice-only lookup must stay offline even after expiry.
            val voice = manager()
            voice.loadInstalled(task)
            assertTrue(voice.ready("fr"))
            assertEquals(first, voice.selection("fr"))
            assertTrue(requests.isEmpty())
            detector = gzip("silero2")
            models.list(false, task)
            assertEquals(listOf("models.json", "models"), requests)
            assertTrue(models.updating("fr"))
            mode = "short"
            models.install("fr", task) { _, _ -> }
            assertEquals(first, models.selection("fr"))
            mode = "online"
            requests.clear()
            models.install("fr", task) { _, _ -> }
            assertEquals(listOf("vad.onnx.gz"), requests)
            val second = models.selection("fr")
            assertEquals(first.model, second.model)
            assertEquals("silero2", second.vad.readText())
            models.prune()
            assertFalse(first.vad.exists())
            assertFalse(File(first.vad.path + ".json").exists())
            assertTrue(first.model.exists())
            name = "fr-v2.tzf.gz"
            languages = """["fr-FR","fr-CA","de"]"""
            weights = gzip("third")
            detector = gzip("silero3")
            models.list(true, task)
            assertTrue(models.updating("fr"))
            assertTrue(models.updating("fr-ca"))
            assertEquals("fr", models.selection("fr-ca").code)
            val cancelled = CaptionDownload()
            assertThrows(InterruptedIOException::class.java) {
                models.install("fr", cancelled) { _, _ -> cancelled.cancel() }
            }
            for (failure in listOf("wrongHash", "short", "invalid")) {
                mode = failure
                models.install("fr", task) { _, _ -> }
                assertEquals(second, models.selection("fr"))
                assertTrue(dir.listFiles()!!.none { it.name.endsWith(".part") })
            }
            mode = "offline"
            now += 24 * 60 * 60_000L
            models = manager()
            models.list(false, task)
            assertFalse(models.updating("fr"))
            assertEquals(second, models.selection("fr"))
            mode = "online"
            models.list(true, task)
            models.install("de", task) { _, _ -> }
            val latest = models.selection("fr")
            assertEquals("third", latest.model.readText())
            assertEquals("fr-fr", latest.code)
            assertEquals("fr-ca", models.selection("fr-ca").code)
            assertEquals("silero3", latest.vad.readText())
            models.prune()
            assertFalse(second.model.exists())
            assertTrue(latest.model.exists())
            assertTrue(latest.vad.exists())
            assertFalse(models.updating("fr"))
            mode = "broken"
            name = "changed.tzf.gz"
            models.list(true, task)
            assertEquals(latest, models.selection("fr"))
            assertEquals("${base}fr-v2.tzf.gz", manager().list(false, task).getValue("fr-ca").url)
            models.clear()
            assertFalse(models.ready("fr"))
        } finally { dir.deleteRecursively() }
    }

    @Test fun contextIsOptionalAndUsesStandardUtf8() {
        assertNull(CaptionContext().roles)
        val context = CaptionContext("Hagrid\nAlbus", "", "𠮷田")
        assertEquals(3, context.terms)
        assertEquals("Hagrid / Albus", String(context.roles!!, Charsets.UTF_8))
        assertEquals("𠮷田", String(context.names, Charsets.UTF_8))
        assertNotNull(CaptionContext(titles = "Title").roles)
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
                if (samples == 0) assertEquals(.25f * .98074f, frame[0], .00001f)
                if (samples >= 640) assertEquals(0f, frame[0], .00001f)
                samples += n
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
        clock.add(cues, 70000)
        assertNull(clock.at(70240))
        assertEquals(cues.first().copy(endMs = 70951), clock.at(70241))
        assertNull(clock.at(70951))
        assertEquals(71001L, clock.nextBoundaryMs(70951))
        assertEquals(cues.last().copy(endMs = 72401), clock.at(71440))
        assertNull(clock.at(72401))
        clock.add(cues, 72401)
        assertNull(clock.at(72401))
        assertEquals(2, clock.late)
        assertEquals(2, clock.dropped)
    }

    @Test fun shortWordsLingerAndSeparateBatchesClampWithoutMovingStarts() {
        val timeline = CaptionTimeline()
        timeline.add(listOf(CaptionCue(100, 310, "Yes")), 0)
        assertEquals(1500L, timeline.at(100)?.endMs)
        timeline.add(listOf(CaptionCue(1700, 3800, "Longer dialogue.")), 120)
        timeline.add(listOf(CaptionCue(1200, 1470, "No")), 130)
        assertEquals(1150L, timeline.at(1100)?.endMs)
        assertNull(timeline.at(1150))
        assertEquals(CaptionCue(1200, 1650, "No"), timeline.at(1200))
        assertNull(timeline.at(1650))
        assertEquals(4150L, timeline.at(1700)?.endMs)
        assertNull(timeline.at(4150))
        assertEquals(0, timeline.dropped)
        timeline.add(listOf(CaptionCue(4200, 4800, "Late")), 4700)
        assertEquals(6100L, timeline.at(4700)?.endMs)
        assertEquals(1, timeline.late)
    }

    @Test fun codecFallbackAndSinkFlushKeepBufferedFinals() {
        val timeline = CaptionTimeline()
        val cue = CaptionCue(2000, 2500, "Yes")
        timeline.add(listOf(cue), 0)
        timeline.add(listOf(cue), 1000, live = true)
        timeline.flushLive()
        assertEquals("Yes", timeline.at(2000)?.text)
        assertEquals(1, timeline.dropped)
        timeline.add(listOf(cue), 3600, live = true)
        timeline.flushLive()
        assertNull(timeline.at(3600))
        assertEquals(2, timeline.dropped)
    }

    @Test fun contextStopsAtWholeUtf8TermsAndCountsOnlyRetainedNames() {
        val name = "𠮷".repeat(1023)
        val hints = CaptionContext("$name\nA\nAlbus", "Zoë\n" + "é".repeat(2047), "英雄")
        assertEquals("$name / A", String(hints.roles!!, Charsets.UTF_8))
        assertEquals(4096, hints.roles!!.size)
        assertEquals("Zoë", String(hints.cast, Charsets.UTF_8))
        assertEquals("英雄", String(hints.names, Charsets.UTF_8))
        assertEquals(4, hints.terms)
        val unbroken = CaptionContext(titles = "洋".repeat(1500))
        assertEquals("洋".repeat(1365), String(unbroken.names, Charsets.UTF_8))
    }

    @Test fun inferenceOwnerReusesHandlesUntilSelectionChangesAndClosesOnlyOnce() {
        val calls = mutableListOf<String>()
        val api = object : CaptionNative {
            override fun load(pack: String, vad: String): Long { calls.add("load"); return 11L }
            override fun start(models: Long, code: String, roles: ByteArray?, cast: ByteArray, titles: ByteArray): Long {
                calls.add("start $code")
                if (code == "bad") throw UnsatisfiedLinkError("missing symbol")
                return 12L
            }
            override fun stop(session: Long) { assertEquals(12L, session); calls.add("stop") }
            override fun free(models: Long) { assertEquals(11L, models); calls.add("free") }
        }
        val owner = CaptionEngine { api }
        val first = CaptionSelection("en", File("pack"), File("vad"), "en")
        val hints = CaptionContext("Hagrid")
        repeat(10) { assertEquals(12L, owner.acquire(first.copy(), hints)) }
        assertEquals(listOf("load", "start en"), calls)
        owner.acquire(first.copy(vad = File("vad2")), hints)
        owner.close()
        owner.close()
        assertEquals(List(2) { listOf("load", "start en", "stop", "free") }.flatten(), calls)
        assertThrows(UnsatisfiedLinkError::class.java) { owner.acquire(first.copy(code = "bad"), hints) }
        owner.close()
        assertEquals(listOf("load", "start bad", "free"), calls.takeLast(3))
    }

    @Test fun packetTimeoutIgnoresBufferingAndBufferedLeadButCatchesStarvation() {
        val timer = CaptionWatchdog()
        assertFalse(timer.expired(0, false, null, false))
        assertFalse(timer.expired(30000, true, null, false))
        assertFalse(timer.expired(31999, true, null, false))
        assertTrue(timer.expired(32000, true, null, false))
        assertFalse(timer.expired(32000, true, 62000, false))
        assertFalse(timer.expired(61000, true, 62000, false))
        assertFalse(timer.expired(62000, true, 62000, true))
        assertFalse(timer.expired(65000, true, 62000, false))
        assertFalse(timer.expired(67999, true, 62000, false))
        assertTrue(timer.expired(68000, true, 62000, false))
        assertFalse(timer.expired(68000, true, 68100, false))
    }

    @Test fun fallbackDropsStaleEpochsAndNeverQueuesMoreThanThreeSecondsOfLag() {
        val timeline = CaptionTimeline()
        timeline.add(listOf(CaptionCue(0, 200, "obsolete")), 10000, true)
        assertNull(timeline.at(10000))
        timeline.add(listOf(CaptionCue(9800, 10000, "first")), 10000, true)
        assertEquals("first", timeline.at(10000)?.text)
        repeat(40) { timeline.add(listOf(CaptionCue(9900, 10000, "word$it")), 10000, true) }
        assertEquals("first", timeline.at(10000)?.text)
        assertTrue((10000L..13000L step 50).any { timeline.at(it)?.text == "word39" })
        assertTrue(timeline.dropped >= 39)
        assertNull(timeline.at(16000))
    }

    @Test fun denseFutureCuesAreNotEvictedByAnEntryLimit() {
        val timeline = CaptionTimeline()
        val cues = List(300) { CaptionCue(it * 100L, it * 100L + 70, "word $it") }
        timeline.add(cues, 0)
        for (cue in cues) assertEquals(cue.text, timeline.at(cue.startMs)?.text)
        assertEquals(300, timeline.finalized)
        assertEquals(0, timeline.dropped)
        assertEquals(0, timeline.late)
    }

    @Test fun surroundDialogPrioritizesCenterAndRejectsLfe() {
        for (channels in listOf(5, 6, 8)) for (floating in listOf(false, true)) {
            val mix = CaptionMix(channels, 0)
            fun isolated(channel: Int): Float {
                val input = ByteBuffer.allocate(4 * channels).order(ByteOrder.nativeOrder())
                repeat(channels) { i ->
                    if (floating) input.putFloat(if (channel == i) .5f else 0f)
                    else input.putShort(if (channel == i) 16384 else 0)
                }
                input.flip()
                return mix.mono(input, floating)
            }
            assertEquals(.375f, isolated(2), .0001f)
            assertEquals(.06f, isolated(0), .0001f)
            assertEquals(.06f, isolated(1), .0001f)
            if (channels != 5) assertEquals(0f, isolated(3), 0f)
            assertEquals(.015f, (3 until channels).sumOf { isolated(it).toDouble() }.toFloat(), .0001f)
        }
        assertEquals("5.1/center", CaptionMix(6, 0xFC).mode)
        assertEquals("7.1/center", CaptionMix(8, 0x18FC).mode)
        assertEquals("5ch/average", CaptionMix(5, 0xEC).mode) // no FC
    }

    @Test fun highPassSuppressesRumbleButPreservesSpeechAcrossPacketBoundaries() {
        fun rms(hz: Int): Double {
            var squares = 0.0
            var count = 0
            val converter = CaptionResampler { frame, n ->
                repeat(n) { i -> if (++count > 1600) squares += frame[i] * frame[i] }
            }
            repeat(100) { packet ->
                val bytes = ByteBuffer.allocate(160 * 4).order(ByteOrder.nativeOrder())
                repeat(160) { bytes.putFloat(sin(2 * PI * hz * (packet * 160 + it) / 16000).toFloat()) }
                bytes.flip()
                converter.accept(bytes, 16000, 1, true)
            }
            converter.drain()
            return sqrt(squares / (count - 1600))
        }
        assertTrue(rms(25) < .19)
        assertTrue(rms(1000) > .69)
    }

    @Test fun longFinalUsesWholeWordsAndProportionalContiguousPages() {
        val words = "one two six ten cat dog".split(" ").mapIndexed { i, word ->
            """{"text":"$word","start":$i,"end":${i+1}}"""
        }
        val cues = finalCues("""[{"type":"commit","words":[${words.joinToString()}]}]""", 100000, 7)
        assertEquals(listOf("One two\nsix ten", "Cat dog"), cues.map { it.text })
        assertEquals(100L, cues.first().startMs)
        assertEquals(4190L, cues.first().endMs)
        assertEquals(cues.first().endMs, cues.last().startMs)
        assertEquals(6100L, cues.last().endMs)
        val timeline = CaptionTimeline()
        timeline.add(cues, 0)
        assertNull(timeline.at(4140))
        assertEquals(cues.last().copy(endMs = 6450), timeline.at(4190))
    }

    @Test fun sentenceBoundariesAndPausesStaySeparateEvenInOneCommit() {
        val cues = finalCues("""[{"type":"commit","words":[
            {"text":"Dr.","start":0,"end":0.3},{"text":"West!","start":0.4,"end":1},
            {"text":"Wait","start":1,"end":1.5},{"text":"Wait","start":3,"end":4}]}]""", 0)
        assertEquals(listOf("Dr. West!", "Wait", "Wait"), cues.map { it.text })
        val fallback = CaptionTimeline()
        fallback.add(cues.map { it.copy(startMs = it.startMs + 6000, endMs = it.endMs + 6000) }, 10000L, live = true)
        assertEquals("Dr. West!", fallback.at(10000)?.text)
        assertEquals("Wait", fallback.at(11450)?.text)
        assertNull(fallback.at(14300))
    }

    private fun dialogue(text: String): List<CaptionCue> {
        val words = text.split(" ").mapIndexed { i, word ->
            org.json.JSONObject().put("text", word).put("start", i * .25).put("end", (i + 1) * .25)
        }
        return finalCues("""[{"type":"commit","words":[${words.joinToString()}]}]""", 3_000_000)
    }

    @Test fun softInterjectionsSurviveEvenWithVeryShortWordTimestamps() {
        val cues = finalCues("""[{"type":"commit","words":[
            {"text":"…yes!","start":0,"end":0.04},
            {"text":"but","start":2,"end":2.08},{"text":"why?","start":2.08,"end":2.20}]}]""", 0)
        assertEquals(listOf("…Yes!", "But why?"), cues.map { it.text })
        val timeline = CaptionTimeline()
        timeline.add(cues, 0)
        assertEquals(1400L, timeline.at(0)?.endMs)
        assertEquals(3400L, timeline.at(2000)?.endMs)
        assertEquals("With these people?", dialogue("with these people?").single().text)
        assertEquals("‘Écoutez bien.’", dialogue("‘écoutez bien.’").single().text)
    }

    @Test fun clausesAndSentencesUseProportionalPagesWithoutOverlapping() {
        val clause = dialogue("harry cannot live in our world, not yet, it's not safe for him.")
        assertEquals(listOf("Harry cannot live in our world, not yet,", "It's not safe for him."), clause.map { it.text })
        val text = "a letter? what, with these people? he'll stay here until we can get him home!"
        val cues = dialogue(text)
        assertEquals(3, cues.size)
        assertEquals("A letter?", cues.first().text)
        assertEquals("What, with these people?", cues[1].text)
        assertEquals("He'll stay here until we can get him home!", cues.last().text.replace('\n', ' '))
        val duration = text.split(' ').size * 250L
        val total = cues.sumOf { it.text.length }
        assertEquals(3000L + duration * cues.first().text.length / total, cues[1].startMs)
        assertEquals(3000L + duration, cues.last().endMs)
        val timeline = CaptionTimeline()
        timeline.add(cues, 0)
        for ((current, next) in cues.zipWithNext()) {
            assertEquals(current.endMs, next.startMs)
            assertEquals(next.startMs - 50, timeline.at(current.startMs)?.endMs)
        }
        assertTrue(cues.all { it.text.lines().size <= 2 && it.text.lines().all { line -> line.length <= 42 } })
    }
}

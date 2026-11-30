package com.gdstream

import android.graphics.Bitmap
import android.os.Looper
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackGroup
import androidx.media3.common.Tracks
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.extractor.text.CueDecoder
import androidx.media3.extractor.text.CueEncoder
import androidx.media3.extractor.text.DefaultSubtitleParserFactory
import androidx.media3.extractor.text.SubtitleParser
import androidx.media3.ui.SubtitleView
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Answers
import org.mockito.Mockito.*
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class DiscCuePresentationTest {
    private val view = SubtitleView(RuntimeEnvironment.getApplication())
    private val main = shadowOf(Looper.getMainLooper())
    private val player = mock(Player::class.java)
    private var positionMs = 0L
    private val recognition = Executors.newSingleThreadExecutor()
    private val entered = CountDownLatch(1)
    private val release = CountDownLatch(1)
    private val ocr = mock(DvdSubtitleOcr::class.java) { call ->
        if (call.method.name == "recognizeDialogue") {
            entered.countDown()
            check(release.await(10, TimeUnit.SECONDS))
            "Preferred lettering"
        } else Answers.RETURNS_DEFAULTS.answer(call)
    }

    init {
        `when`(player.currentPosition).thenAnswer { positionMs }
        `when`(player.isPlaying).thenReturn(true)
        `when`(player.playbackParameters).thenReturn(PlaybackParameters.DEFAULT)
        `when`(player.currentTracks).thenReturn(Tracks.EMPTY)
    }

    // Inspect the actual list the Media3 view supplies to its canvas on the next draw.
    @Suppress("UNCHECKED_CAST")
    private fun visible() = SubtitleView::class.java.getDeclaredField("cues").let {
        it.isAccessible = true
        it.get(view) as List<Cue>
    }

    private fun awaitOcrStart() {
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (entered.count > 0 && System.nanoTime() < until) {
            main.idle()
            entered.await(5, TimeUnit.MILLISECONDS)
        }
        assertEquals(0L, entered.count)
    }

    private fun finishOcr() {
        release.countDown()
        recognition.submit {}.get(5, TimeUnit.SECONDS)
        main.idle()
    }

    private fun dvd(ready: Boolean) {
        val source = DvdSpu.Source(byteArrayOf(), IntArray(16), 480)
        val window = DvdSubtitleWindow(0, 4_000_000, listOf(DvdSpu.Cue(0, 100_000, 115_000, source)))
        val pixels = IntArray(120 * 20) { if (it % 6 < 3) -1 else 0 }
        val frame = DvdSpu.Bitmap(0, 0, 300, 380, 120, 20, pixels, true)
        DiscSubtitlePresenter("dvd", player, view, ocr, recognition, { frame }) { _, _ -> window }.use { presenter ->
            presenter.selectDvd(0, 0)
            awaitOcrStart()
            if (ready) finishOcr()
            assertTrue(visible().isEmpty())
            positionMs = 100
            main.idleFor(60, TimeUnit.MILLISECONDS)
            val style = if (ready) "Preferred lettering" else "\uFFFC"
            assertEquals(style, visible().single().text.toString())
            view.layout(0, 0, 640, 360)
            assertEquals(style, visible().single().text.toString())
            positionMs = 115
            main.idleFor(15, TimeUnit.MILLISECONDS)
            assertTrue(visible().isEmpty())
            if (!ready) finishOcr()
            assertTrue(visible().isEmpty())
        }
    }

    @Test fun dvdReadyTextIsFirstAndClearsAtTheSpuStop() = dvd(true)
    @Test fun dvdShortFallbackClearsWhileOcrIsStillRunning() = dvd(false)

    @Test fun firstDvdCueAfterColdSeekUsesBitmapWithoutStartingOcr() {
        positionMs = 1000
        val source = DvdSpu.Source(byteArrayOf(), IntArray(16), 480)
        val window = DvdSubtitleWindow(900_000, 4_000_000, listOf(DvdSpu.Cue(0, 50_000, 120_000, source)))
        val frame = DvdSpu.Bitmap(0, 0, 300, 380, 120, 20, IntArray(2400) { if (it % 6 < 3) -1 else 0 }, true)
        DiscSubtitlePresenter("dvd", player, view, ocr, recognition, { frame }) { _, _ -> window }.use { presenter ->
            presenter.selectDvd(0, 0)
            val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (visible().isEmpty() && System.nanoTime() < until) {
                main.idle()
                Thread.sleep(5)
            }
            assertEquals("\uFFFC", visible().single().text.toString())
            assertEquals(1L, entered.count)
            positionMs = 1020
            main.idleFor(20, TimeUnit.MILLISECONDS)
            assertTrue(visible().isEmpty())
        }
    }

    private fun pgs(ready: Boolean, switchOff: Boolean = false) {
        val format = Format.Builder().setId("4768").setSampleMimeType(MimeTypes.APPLICATION_PGS).setLanguage("eng").build()
        val delivered = format.buildUpon().setSampleMimeType(MimeTypes.APPLICATION_MEDIA3_CUES).setCodecs(MimeTypes.APPLICATION_PGS).build()
        val tracks = Tracks(listOf(Tracks.Group(TrackGroup(delivered), false, intArrayOf(C.FORMAT_HANDLED), booleanArrayOf(true))))
        DiscSubtitlePresenter("pgs", player, view, ocr, recognition) { _, _ -> null }.use { presenter ->
            val factory = DiscPgsParserFactory(DefaultSubtitleParserFactory(), presenter.bufferedPgs)
            factory.sampleTimeUs = 100_000
            // One lower-centre 120x20 object on a 720x480 plane with alternating ink and transparent stripes.
            val pcs = byteArrayOf(0x16, 0, 19, 2, -48, 1, -32, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 44, 1, 124)
            val palette = byteArrayOf(0x14, 0, 7, 0, 0, 1, -1, -128, -128, -1)
            val obj = byteArrayOf(0x15, 9, 107, 0, 0, 0, -64, 0, 9, 100, 0, 120, 0, 20)
            val sample = pcs + palette + obj + ByteArray(2400) { if (it % 6 < 3) 1 else 2 } + byteArrayOf(-128, 0, 0)
            lateinit var group: CueGroup
            factory.create(format).parse(sample, SubtitleParser.OutputOptions.allCues()) {
                val encoded = CueEncoder().encode(it.cues, it.durationUs)
                group = CueGroup(CueDecoder().decode(100_000, encoded, 0, encoded.size).cues, 100_000)
            }
            recognition.submit {}.get(5, TimeUnit.SECONDS)
            assertEquals(1L, entered.count)
            `when`(player.currentTracks).thenReturn(tracks)
            presenter.onTracksChanged(tracks)
            awaitOcrStart()
            if (ready) finishOcr()
            positionMs = 100
            view.setCues(group.cues)
            presenter.onCues(group)
            // Even if PlayerView writes last on reattachment, inspect its first possible paint.
            view.setCues(group.cues)
            view.viewTreeObserver.dispatchOnPreDraw()
            val style = if (ready) "Preferred lettering" else "\uFFFC"
            assertEquals(style, visible().single().text.toString())
            positionMs++
            if (switchOff) {
                `when`(player.currentTracks).thenReturn(Tracks.EMPTY)
                presenter.onTracksChanged(Tracks.EMPTY)
                finishOcr()
                view.viewTreeObserver.dispatchOnPreDraw()
                assertTrue(visible().isEmpty())
                return@use
            }
            if (!ready) finishOcr()
            view.layout(0, 0, 640, 360)
            presenter.onCues(group)
            assertEquals(style, visible().single().text.toString())
            view.setCues(emptyList())
            presenter.onCues(CueGroup(emptyList(), 110_000))
            view.viewTreeObserver.dispatchOnPreDraw()
            assertTrue(visible().isEmpty())
        }
    }

    @Test fun preparedPgsTextSurvivesReadAheadBeyondTheBitmapCache() {
        val prep = DiscCueLookahead<BufferedPgsDialogues.Key, DiscDialogue>(96, recognition, { it() }, { 0L },
            { "prepared" }, keepDecodedFrame = false) { _, _, _ -> }
        val buffered = BufferedPgsDialogues(prep)
        buffered.select("4768", 0)
        val frame = DiscDialogue(Bitmap.createBitmap(128, 32, Bitmap.Config.ARGB_8888), 1)
        try {
            val keys = (1..24).map {
                val pts = it * 1_000_000L
                val token = buffered.buffer("4768", pts, frame.bitmap.byteCount) { frame }
                recognition.submit {}.get(5, TimeUnit.SECONDS)
                BufferedPgsDialogues.Key("4768", pts, token)
            }
            for (key in keys) assertEquals("prepared", buffered.take(key))
        } finally {
            buffered.close()
            recognition.shutdown()
        }
    }

    @Test fun pgsSwitchOffDiscardsOutstandingRecognitionAndPendingDraw() = pgs(false, switchOff = true)
    @Test fun bufferedPgsTextIsFirstIncludingAfterPlayerViewReattachment() = pgs(true)
    @Test fun pgsFallbackSurvivesLateOcrRedrawAndRepeatedDelivery() = pgs(false)
}

package com.gdstream

import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
class TrailerStudioHudTest {
    private fun texts(view: View): List<TextView> = when (view) {
        is TextView -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { texts(view.getChildAt(it)) }
        else -> emptyList()
    }

    @Test fun transportAndArcNeverDrawTwoRepresentationsDuringBuffering() {
        val hud = TrailerStudioHud(RuntimeEnvironment.getApplication(), "Osthe")
        assertTrue(texts(hud.controls).any { it.text == "Osthe" })
        hud.buffering("Loading trailer...")
        hud.playing(false)
        assertTrue(hud.play.text.isEmpty())
        assertEquals(View.VISIBLE, hud.loading.visibility)
        hud.buffering(null)
        assertEquals("Play", hud.play.contentDescription)
        assertTrue(hud.play.text.isNotEmpty())
        assertEquals(View.GONE, hud.loading.visibility)
        hud.playing(true)
        hud.buffering("Buffering...")
        assertTrue(hud.play.text.isEmpty())
        assertEquals(1, (0 until hud.loading.childCount).count { hud.loading.getChildAt(it) is OnyxStudioArc })
        hud.showFit(true)
        assertEquals("Fill", hud.fit.contentDescription)
        assertTrue(texts(hud.controls).any { it.text == "Fill Screen" })
    }

    @Test fun gearAndLanguageOpenTheSameSheetAndReplaceThePreviousTracks() {
        val hud = TrailerStudioHud(RuntimeEnvironment.getApplication(), "Trailer")
        var selected = ""
        hud.onQuality = { hud.option("2160p 4K", true) { selected = "4K" } }
        hud.onLanguage = { hud.option("Tamil") { selected = "Tamil" } }
        hud.gear.performClick()
        assertTrue(hud.showingQuality())
        val quality = texts(hud.settings).single { it.text.contains("2160p") }
        assertTrue(quality.isFocusable)
        quality.performClick()
        assertEquals("4K", selected)
        texts(hud.settings).single { it.text == "Language" }.performClick()
        assertFalse(hud.showingQuality())
        assertTrue(hud.settingsOpen)
        assertFalse(texts(hud.settings).any { it.text.contains("2160p") })
        texts(hud.settings).single { it.text.contains("Tamil") }.performClick()
        assertEquals("Tamil", selected)
        hud.closeSettings()
        assertFalse(hud.settingsOpen)
        assertFalse(texts(hud.controls).any { it.text == "Language" || it.text == "Quality" })
    }

    @Test fun timelineStaysBelowTransportInLandscape() {
        val hud = TrailerStudioHud(RuntimeEnvironment.getApplication(), "Trailer")
        val exact = View.MeasureSpec.EXACTLY
        hud.controls.measure(View.MeasureSpec.makeMeasureSpec(1280, exact), View.MeasureSpec.makeMeasureSpec(720, exact))
        hud.controls.layout(0, 0, 1280, 720)
        fun bounds(view: View) = android.graphics.Rect(0, 0, view.width, view.height).also {
            hud.controls.offsetDescendantRectToMyCoords(view, it)
        }
        assertTrue(bounds(hud.back).bottom < bounds(hud.play).top)
        assertTrue(bounds(hud.play).bottom < bounds(hud.seek).top)
        assertTrue(bounds(hud.seek).centerY() > 600)
        assertTrue(hud.seek.width > 900)
    }
}

package com.gdstream

import android.app.Activity
import android.graphics.Rect
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.ScrollView
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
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

    @Test fun firstGearTapAndBothScrollingTabsSurviveWindowResizes() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val hud = TrailerStudioHud(activity, "Cosmic Samson")
        val qualities = listOf("2160p 4K", "1440p QHD", "1080p FHD", "720p", "480p", "360p")
        val languages = listOf("Malayalam", "Hindi", "Kannada", "Tamil", "Telugu")
        hud.onQuality = { qualities.forEach { hud.option(it) {} } }
        hud.onLanguage = { languages.forEach { hud.option(it) {} } }
        var intercepted = false
        val root = FrameLayout(activity).apply {
            addView(View(activity).apply { setOnTouchListener { _, _ -> intercepted = true; true } })
            addView(hud.controls)
            addView(hud.loading)
            addView(hud.settings)
        }
        val react = com.facebook.react.bridge.BridgeReactContext(activity)
        val host = InlineTrailerHost(com.facebook.react.uimanager.ThemedReactContext(react, activity, "Test", 1))
        val manager = InlineTrailerManager()
        host.hud = hud
        hud.host = host
        host.addView(root, -1, -1)
        activity.setContentView(host)
        hud.applySafeInsets(24, 8, 16, 10)
        fun layout(width: Int, height: Int) {
            fun exact(value: Int) = View.MeasureSpec.makeMeasureSpec(value, View.MeasureSpec.EXACTLY)
            val decor = activity.window.decorView
            val windowHeight = if (width == 390) 844 else height
            decor.measure(exact(width), exact(windowHeight))
            decor.layout(0, 0, width, windowHeight)
            host.measure(exact(width), exact(height))
            host.layout(0, 0, width, height)
        }
        fun tap(view: View) {
            val rect = Rect(0, 0, view.width, view.height)
            root.offsetDescendantRectToMyCoords(view, rect)
            assertTrue(Rect(0, 0, root.width, root.height).contains(rect))
            val now = SystemClock.uptimeMillis()
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val event = MotionEvent.obtain(now, now, action, rect.exactCenterX(), rect.exactCenterY(), 0)
                try { assertTrue(root.dispatchTouchEvent(event)) } finally { event.recycle() }
            }
            shadowOf(Looper.getMainLooper()).idle()
            assertFalse(intercepted)
        }
        for (height in listOf(320, 268)) {
            manager.fullscreen(host, false)
            layout(390, 220)
            assertTrue(hud.portrait)
            manager.fullscreen(host, true)
            assertTrue(hud.awaitingLandscape)
            layout(844, height)
            assertFalse(hud.awaitingLandscape)
            tap(hud.gear)
            assertTrue(hud.showingQuality())
            fun checkRows(labels: List<String>) {
                layout(844, height)
                val panel = hud.settings.getChildAt(0) as ViewGroup
                val list = panel.getChildAt(panel.childCount - 1) as ScrollView
                assertTrue(list.height in 1 until height)
                assertTrue(list.width > 0)
                val rows = texts(list)
                assertEquals(labels, rows.map { it.text.toString() })
                assertTrue(rows.all { it.height > 0 && it.width > 0 && it.isShown })
                assertTrue(list.canScrollVertically(1))
                list.fullScroll(View.FOCUS_DOWN)
            }
            checkRows(qualities)
            texts(hud.settings).single { it.text == "Language" }.performClick()
            checkRows(languages)
            hud.closeSettings()
            manager.fullscreen(host, false)
            assertEquals(View.GONE, hud.settings.visibility)
        }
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

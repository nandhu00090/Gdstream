package com.gdstream

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.text.Cue
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.SubtitleView
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mockito.mock
import org.mockito.Mockito.`when`
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [28])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PlayerViewportTest {
    @Test fun samePausedCueKeepsItsNormalScreenPixelsDuringZoomPanAndFill() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val viewport = PlayerViewport(activity)
        val picture = FrameLayout(activity)
        viewport.addView(picture, 0)
        activity.setContentView(viewport)
        val content = AspectRatioFrameLayout(activity)
        picture.addView(content, FrameLayout.LayoutParams(-1, -1, Gravity.CENTER))
        // Media3 displays anamorphic 720x480 at 16:9.
        val size = VideoSize(720, 480, 32f / 27)
        content.setAspectRatio(size.width * size.pixelWidthHeightRatio / size.height)
        val view = SubtitleView(activity)
        content.addView(view, FrameLayout.LayoutParams(-1, -1))
        view.setPadding(0, 0, 0, 20)
        view.setStyle(CaptionStyleCompat(Color.WHITE, Color.TRANSPARENT, Color.TRANSPARENT,
            CaptionStyleCompat.EDGE_TYPE_OUTLINE, Color.BLACK, Typeface.DEFAULT_BOLD))
        view.setFixedTextSize(TypedValue.COMPLEX_UNIT_PX, 30f)
        val player = mock(Player::class.java)
        `when`(player.videoSize).thenReturn(size)
        assertFalse(player.isPlaying)
        val width = 940
        val height = 600
        fun capture(): Bitmap {
            viewport.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
            viewport.layout(0, 0, width, height)
            return Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { viewport.draw(Canvas(it)) }
        }
        val glyphs = Bitmap.createBitmap(128, 40, Bitmap.Config.ARGB_8888)
        for (y in 0 until 40) for (x in 0 until 128) {
            if (y !in 16..22 && x % 8 < 5) glyphs.setPixel(x, y, Color.WHITE)
        }
        val cues = listOf(
            Cue.Builder().setText("Dear children, have you completed\nyour home work?").build(),
            DiscDialogue(glyphs, 2).fallback(1f, width) { _, _ -> },
            Cue.Builder().setBitmap(glyphs).setPosition(.2f).setPositionAnchor(Cue.ANCHOR_TYPE_START)
                .setLine(.3f, Cue.LINE_TYPE_FRACTION).setLineAnchor(Cue.ANCHOR_TYPE_START).setSize(.25f).build()
        )
        for (cue in cues) {
            picture.scaleX = 1f
            picture.scaleY = 1f
            picture.translationX = 0f
            picture.translationY = 0f
            content.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
            // Capture the old normal-zoom frame as the reference, then keep this cue paused.
            view.setCues(listOf(cue))
            val normal = capture()
            val pixels = IntArray(width * height)
            normal.getPixels(pixels, 0, width, 0, 0, width, height)
            assertTrue(pixels.any { Color.alpha(it) > 0 })
            PlayerSubtitleBinding(player, view).use {
                assertSame(viewport.subtitlePlane, view.parent)
                assertTrue(normal.sameAs(capture()))
                for (scale in listOf(4f, .25f)) {
                    picture.scaleX = scale
                    picture.scaleY = scale
                    assertTrue(normal.sameAs(capture()))
                }
                picture.scaleX = 4f
                picture.scaleY = 4f
                picture.translationX = 118f
                picture.translationY = -164f
                assertTrue(normal.sameAs(capture()))
                content.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                assertTrue(normal.sameAs(capture()))
            }
            assertSame(content, view.parent)
        }
    }
}

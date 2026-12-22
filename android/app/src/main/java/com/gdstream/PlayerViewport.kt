package com.gdstream

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.SubtitleView
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewGroupManager

/** React's animated picture is the first child. The last child always has the same
 * centered FIT bounds as PlayerView's content frame at normal zoom, including DVD pixel aspect. */
internal class PlayerViewport(context: Context) : FrameLayout(context) {
    val subtitlePlane = AspectRatioFrameLayout(context).apply {
        resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
    }

    init {
        addView(subtitlePlane, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT, Gravity.CENTER))
    }

    private var cornerPx = 0f
    private val dockOutline = object : android.view.ViewOutlineProvider() {
        override fun getOutline(view: View, outline: android.graphics.Outline) {
            outline.setRoundRect(0, 0, view.width, view.height, cornerPx)
        }
    }

    fun setDockRadius(dp: Float) {
        val pixels = dp * resources.displayMetrics.density
        if (pixels == cornerPx) return
        cornerPx = pixels
        outlineProvider = if (pixels > 0f) dockOutline else android.view.ViewOutlineProvider.BACKGROUND
        clipToOutline = pixels > 0f
        invalidateOutline()
    }

    private var lastInsets: androidx.core.graphics.Insets? = null
    // System bars and the cutout can change separately within one rotation frame.
    private val refreshLayout = Runnable {
        if (isAttachedToWindow && !rootView.isLayoutRequested) rootView.requestLayout()
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(refreshLayout)
        lastInsets = null
        super.onDetachedFromWindow()
    }

    override fun onApplyWindowInsets(insets: android.view.WindowInsets): android.view.WindowInsets {
        val compat = androidx.core.view.WindowInsetsCompat.toWindowInsetsCompat(insets, this)
        val edges = compat.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars() or
            androidx.core.view.WindowInsetsCompat.Type.displayCutout())
        if (edges != lastInsets) {
            lastInsets = edges
            removeCallbacks(refreshLayout)
            postOnAnimation(refreshLayout)
        }
        return super.onApplyWindowInsets(insets)
    }

    fun fitSubtitles(size: VideoSize) {
        val aspect = if (size.width > 0 && size.height > 0) {
            size.width * size.pixelWidthHeightRatio / size.height
        } else 0f
        subtitlePlane.setAspectRatio(aspect)
        // A media size change (or attaching an already paused player) need not trigger a Yoga pass.
        if (width == 0 || height == 0) return
        subtitlePlane.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
        val left = (width - subtitlePlane.measuredWidth) / 2
        val top = (height - subtitlePlane.measuredHeight) / 2
        subtitlePlane.layout(left, top, left + subtitlePlane.measuredWidth, top + subtitlePlane.measuredHeight)
    }
}

internal class PlayerViewportManager : ViewGroupManager<PlayerViewport>() {
    override fun getName() = "GDStreamPlayerViewport"
    override fun createViewInstance(reactContext: ThemedReactContext) = PlayerViewport(reactContext)
    @com.facebook.react.uimanager.annotations.ReactProp(name = "dockRadius")
    fun setDockRadius(view: PlayerViewport, radius: Float) = view.setDockRadius(radius)

    // React inserts/removes only its own children, before the fixed native subtitle plane.
    override fun getChildCount(parent: PlayerViewport) = parent.childCount - 1
}

/** Move the actual PlayerView subtitle output, preserving its cues, styling and listeners.
 * Follow the picture's attachment so native fullscreen/reparenting also restores its original owner. */
internal class PlayerSubtitleBinding(private val player: Player, private val view: SubtitleView) :
    AutoCloseable, Player.Listener, View.OnAttachStateChangeListener {
    private val origin = view.parent as ViewGroup
    private val originalIndex = origin.indexOfChild(view)
    private val originalParams = view.layoutParams
    private var viewport: PlayerViewport? = null
    private val main = Handler(Looper.getMainLooper())
    private val sync = Runnable { updateParent() }

    init {
        origin.addOnAttachStateChangeListener(this)
        player.addListener(this)
        updateParent()
    }

    private fun updateParent() {
        val host = if (origin.isAttachedToWindow) {
            generateSequence(origin.parent) { it.parent }.filterIsInstance<PlayerViewport>().firstOrNull()
        } else null
        viewport = host
        if (host == null) {
            restore()
            return
        }
        if (view.parent !== host.subtitlePlane) {
            (view.parent as? ViewGroup)?.removeView(view)
            host.subtitlePlane.addView(view, FrameLayout.LayoutParams(originalParams.width, originalParams.height))
        }
        host.fitSubtitles(player.videoSize)
    }

    private fun restore() {
        if (view.parent === origin) return
        (view.parent as? ViewGroup)?.removeView(view)
        origin.addView(view, originalIndex.coerceIn(0, origin.childCount), originalParams)
    }

    // The parent may still be dispatching attach/detach to its children.
    private fun syncAfterTraversal() {
        main.removeCallbacks(sync)
        main.post(sync)
    }

    override fun onViewAttachedToWindow(v: View) = syncAfterTraversal()
    override fun onViewDetachedFromWindow(v: View) = syncAfterTraversal()
    override fun onVideoSizeChanged(videoSize: VideoSize) { viewport?.fitSubtitles(videoSize) }

    override fun close() {
        main.removeCallbacks(sync)
        origin.removeOnAttachStateChangeListener(this)
        player.removeListener(this)
        viewport = null
        restore()
    }
}

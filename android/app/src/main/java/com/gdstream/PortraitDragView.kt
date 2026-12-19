package com.gdstream

import android.annotation.SuppressLint
import android.view.MotionEvent
import android.view.View
import com.facebook.react.bridge.Arguments
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import kotlin.math.abs

/** Distances are in dp. Shrinking moves a point within the picture upwards
 * relative to its top, so the required finger travel depends on the touch Y. */
internal class PortraitDrag(topTravel: Float, shrink: Float, touchY: Float) {
    private val travel = (topTravel - shrink * touchY).coerceAtLeast(1f)
    private var started = false
    private var rejected = false

    fun progress(dx: Float, dy: Float, pointers: Int): Float? {
        if (pointers != 1 || (!started && abs(dx) > 10 && abs(dx) > abs(dy))) rejected = true
        if (rejected) return null
        if (!started && dy <= maxOf(10f, abs(dx) * 1.35f)) return null
        started = true
        return (dy / travel).coerceIn(0f, 1f)
    }
}

// Only the existing touch plane participates. The video, controls, seekbar and
// subtitle plane keep their original parents throughout the transition.
internal class PortraitDragView(private val react: ThemedReactContext) : View(react) {
    var topTravel = 0f
    var shrink = 0f
    private var downX = 0f
    private var downY = 0f
    private var drag: PortraitDrag? = null

    @SuppressLint("ClickableViewAccessibility") // RN owns tap, long-press and accessibility.
    override fun onTouchEvent(event: MotionEvent): Boolean {
        val density = resources.displayMetrics.density
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.rawX
                downY = event.rawY
                drag = if (topTravel > 0) PortraitDrag(topTravel, shrink, event.y / density) else null
            }
            MotionEvent.ACTION_MOVE -> {
                if (topTravel <= 0) return true
                // Local coordinates change under scale/translation. Raw coordinates
                // remain in screen space even after the original hit area moves.
                val value = drag?.progress((event.rawX - downX) / density,
                    (event.rawY - downY) / density, event.pointerCount) ?: return true
                UIManagerHelper.getEventDispatcherForReactTag(react, id)?.dispatchEvent(
                    Progress(UIManagerHelper.getSurfaceId(react), id, value))
            }
            MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_UP -> drag = null
        }
        return true
    }

    private class Progress(surface: Int, tag: Int, private val progress: Float) : Event<Progress>(surface, tag) {
        override fun getEventName() = "topWatchDrag"
        override fun getEventData() = Arguments.createMap().apply { putDouble("progress", progress.toDouble()) }
    }
}

internal class PortraitDragManager : SimpleViewManager<PortraitDragView>() {
    override fun getName() = "OnyxPortraitDrag"
    override fun createViewInstance(context: ThemedReactContext) = PortraitDragView(context)
    @ReactProp(name = "topTravel") fun travel(view: PortraitDragView, value: Float) { view.topTravel = value }
    @ReactProp(name = "shrink") fun shrink(view: PortraitDragView, value: Float) { view.shrink = value }
    override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
        mapOf("topWatchDrag" to mapOf("registrationName" to "onWatchDrag"))
}

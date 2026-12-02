package com.gdstream

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.SystemClock
import android.view.View
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import kotlin.math.min

class OnyxStudioArc(context: Context) : View(context) {
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = 2f * resources.displayMetrics.density
    }
    private val ruby = Color.rgb(225, 29, 72)
    override fun onDraw(canvas: Canvas) {
        val radius = (min(width, height) - stroke.strokeWidth) / 2f
        if (radius <= 0) return
        canvas.save()
        canvas.translate(width / 2f, height / 2f)
        canvas.rotate((SystemClock.uptimeMillis() % 900) * 0.4f)
        stroke.color = ruby
        canvas.drawArc(-radius, -radius, radius, radius, -90f, 196f, false, stroke)
        stroke.color = Color.WHITE
        canvas.drawArc(-radius, -radius, radius, radius, 124f, 62f, false, stroke)
        canvas.restore()
        if (isShown && windowVisibility == VISIBLE) postInvalidateOnAnimation()
    }
}

class StudioArcManager : SimpleViewManager<OnyxStudioArc>() {
    override fun getName() = "OnyxStudioArc"
    override fun createViewInstance(context: ThemedReactContext) = OnyxStudioArc(context)
}

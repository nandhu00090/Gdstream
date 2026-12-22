package com.gdstream

import android.widget.FrameLayout
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event

/** One native stage per Details session. Rotation only resizes the stage. */
internal class InlineTrailerHost(private val react: ThemedReactContext) : FrameLayout(react), LifecycleEventListener {
    var cacheKey = ""
    var title = ""
    var fullscreen = false
    var hud: TrailerStudioHud? = null
    var dispose: (() -> Unit)? = null
    private var started = false
    private var layoutPending = false
    private var loading = true

    // The inline 16:9 slot is already wide in portrait. Check the activity
    // window as well as the stage before revealing the fullscreen controls.
    val landscapeReady get() = rootView.width > rootView.height && width > height && height > 0

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        val current = hud ?: return
        if (current.awaitingLandscape && landscapeReady) current.updateMode()
    }

    fun signal(action: String) {
        if (!started) return
        val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(react, id)
        dispatcher?.dispatchEvent(TrailerAction(UIManagerHelper.getSurfaceId(react), id, action))
    }

    fun cover(show: Boolean) {
        if (loading == show) return
        loading = show
        signal(if (show) "loading" else "ready")
        if (!show) hud?.let { it.showControls(true); it.onInteraction() }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        react.addLifecycleEventListener(this)
        keepScreenOn = true
        start()
    }

    fun start() {
        if (started || !isAttachedToWindow || cacheKey.isEmpty()) return
        started = true
        react.getNativeModule(SecurityVaultModule::class.java)?.mountTrailer(cacheKey, title, null, this)
            ?: signal("failure")
    }

    // React lays out the host. WebView, dynamic controls and decoded aspect
    // changes also need native child layout passes between React commits.
    override fun requestLayout() {
        super.requestLayout()
        if (layoutPending || !isAttachedToWindow) return
        layoutPending = true
        postOnAnimation {
            layoutPending = false
            if (started && width > 0 && height > 0) {
                measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
                layout(left, top, right, bottom)
            }
        }
    }

    fun release() {
        react.removeLifecycleEventListener(this)
        started = false
        keepScreenOn = false
        hud?.dismissSheet()
        hud = null
        dispose?.invoke()
        dispose = null
        removeAllViews()
    }

    override fun onDetachedFromWindow() {
        release()
        super.onDetachedFromWindow()
    }

    override fun onHostPause() {
        signal("close")
        release()
    }
    override fun onHostResume() {}
    override fun onHostDestroy() = release()

    private class TrailerAction(surface: Int, tag: Int, private val action: String) :
        Event<TrailerAction>(surface, tag) {
        override fun getEventName() = "topTrailerAction"
        override fun getEventData() = Arguments.createMap().apply { putString("action", action) }
        override fun canCoalesce() = false
    }
}

internal class InlineTrailerManager : SimpleViewManager<InlineTrailerHost>() {
    override fun getName() = "OnyxInlineTrailer"
    override fun createViewInstance(context: ThemedReactContext) = InlineTrailerHost(context)
    @ReactProp(name = "cacheKey") fun key(view: InlineTrailerHost, key: String?) { view.cacheKey = key.orEmpty() }
    @ReactProp(name = "title") fun title(view: InlineTrailerHost, title: String?) { view.title = title.orEmpty() }
    @ReactProp(name = "seekSide") fun seekSide(view: InlineTrailerHost, side: String?) {
        view.hud?.showSeekSide(side)
    }
    @ReactProp(name = "fullscreen") fun fullscreen(view: InlineTrailerHost, fullscreen: Boolean) {
        if (view.fullscreen == fullscreen) return
        view.hud?.closeSettings()
        view.fullscreen = fullscreen
        view.hud?.updateMode()
        view.requestApplyInsets()
    }
    override fun onAfterUpdateTransaction(view: InlineTrailerHost) {
        super.onAfterUpdateTransaction(view)
        view.start()
    }
    override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
        mapOf("topTrailerAction" to mapOf("registrationName" to "onTrailerAction"))
    override fun onDropViewInstance(view: InlineTrailerHost) {
        view.release()
        super.onDropViewInstance(view)
    }
}

package com.gdstream

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.StateListAnimator
import android.animation.ValueAnimator
import android.app.Dialog
import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.ClipDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.StateListDrawable
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.widget.*
import kotlin.math.roundToInt

// The native panel receives the current viewport minus system insets and
// outer margins. Keep the list bounded even during a short rotation frame.
internal fun trailerOptionsHeight(panelHeight: Int, chromeHeight: Int, rowHeight: Int, rows: Int): Int =
    minOf((panelHeight - chromeHeight).coerceAtLeast(1), rowHeight * rows.coerceAtLeast(1))

/** Native dialog chrome shared by the direct-stream and embed trailer engines. */
internal class TrailerStudioHud(private val context: Context, title: String) {
    private val ruby = Color.rgb(225, 29, 72)
    private val silver = Color.rgb(191, 196, 206)
    private val medium = font("PlusJakartaSans-Medium")
    private val bold = font("PlusJakartaSans-Bold")
    private val semibold = font("PlusJakartaSans-SemiBold")
    private val icons = font("MaterialIcons")
    private fun font(name: String) = runCatching { Typeface.createFromAsset(context.assets, "fonts/$name.ttf") }.getOrDefault(Typeface.DEFAULT)
    private fun dp(value: Int) = (context.resources.displayMetrics.density * value).roundToInt()
    private fun box(color: Int, radius: Int, stroke: Int = 0) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
        if (stroke != 0) setStroke(dp(1), stroke)
    }
    // A translucent material for the native dialog. Never sample or blur the video surface itself.
    private fun glassSurface(radius: Int, panel: Boolean = false, focused: Boolean = false) =
        GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            if (panel) intArrayOf(0xF01B1D26.toInt(), 0xEE0F1017.toInt(), 0xF307080C.toInt())
            else intArrayOf(0xBB262831.toInt(), 0xA8101119.toInt(), 0xB007080C.toInt())
        ).apply {
            cornerRadius = dp(radius).toFloat()
            setStroke(dp(1), if (focused) Color.WHITE else 0x24FFFFFF)
        }

    private val television = (context.resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) ==
        Configuration.UI_MODE_TYPE_TELEVISION
    private fun tick(view: View) {
        if (!television) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
    }

    private fun text(label: String, size: Int = 14, face: Typeface = medium) = TextView(context).apply {
        text = label
        textSize = size.toFloat()
        typeface = face
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER_VERTICAL
        isSingleLine = true
        ellipsize = android.text.TextUtils.TruncateAt.END
    }
    private fun button(view: TextView, fill: Int = Color.TRANSPARENT, stroke: Int = 0, glass: Boolean = false): TextView = view.apply {
        isFocusable = true
        background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused),
                if (glass) glassSurface(40, focused = true) else box(0x55282A32, 40, Color.WHITE))
            addState(intArrayOf(), if (glass) glassSurface(40) else box(fill, 40, stroke))
        }
        fun pressScale(value: Float) = AnimatorSet().apply {
            playTogether(ObjectAnimator.ofFloat(view, View.SCALE_X, value), ObjectAnimator.ofFloat(view, View.SCALE_Y, value))
            duration = 125
        }
        stateListAnimator = StateListAnimator().apply {
            addState(intArrayOf(android.R.attr.state_pressed), pressScale(0.94f))
            addState(intArrayOf(), pressScale(1f))
        }
    }
    private fun icon(glyph: Char, name: String, size: Int = 23, diameter: Int = 44) =
        button(object : TextView(context) {
            override fun performClick(): Boolean {
                tick(this)
                return super.performClick()
            }
        }, glass = true).apply {
            text = glyph.toString()
            typeface = icons
            textSize = size.toFloat()
            setTextColor(Color.WHITE)
            includeFontPadding = false
            contentDescription = name
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(diameter), dp(diameter))
        }
    fun gesturePill() = glassSurface(30)
    private fun row() = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun column() = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private fun weighted() = LinearLayout.LayoutParams(0, -2, 1f)
    private fun frame(width: Int, height: Int, gravity: Int) = FrameLayout.LayoutParams(width, height, gravity)
    val controls = FrameLayout(context).apply {
        translationZ = dp(1).toFloat()
        // A background drawable cannot intercept picture taps. Leave the center completely clear.
        background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(
            0xC007080C.toInt(), 0x7307080C, 0x2407080C, 0x0007080C,
            0x0007080C, 0x0007080C, 0x3007080C, 0x8407080C.toInt(), 0xD607080C.toInt()
        ))
    }
    private val top = row().apply { elevation = dp(2).toFloat() }
    private val timeline = row()
    val back = icon('\ue5c4', "Back")
    val gear = icon('\ue8b8', "Settings")
    val fit = icon('\ue85b', "Fit")
    val landscapeSeekBubble = FrameLayout(context).apply {
        visibility = View.GONE
        layoutParams = frame(-1, -1, Gravity.CENTER)
    }
    val rewind = icon('\ue059', "Back 10 seconds", 31, 52)
    val play = icon('\ue034', "Pause", 40, 72)
    val forward = icon('\ue056', "Forward 10 seconds", 31, 52)
    val qualityBadge = text("Auto", 11, semibold).apply {
        background = box(0xBD161720.toInt(), 6)
        setPadding(dp(6), dp(2), dp(6), dp(2))
    }
    val languageLabel = text("", 12).apply { setTextColor(silver) }
    private fun timestamp(label: String) = text(label, 13, semibold).apply {
        fontFeatureSettings = "tnum"
        minWidth = paint.measureText(label).roundToInt()
        gravity = Gravity.CENTER
    }
    val elapsed = timestamp("00:00")
    val remaining = timestamp("-00:00")

    private var scrubbing = false
    private val handle = object : GradientDrawable() {
        var sizeFactor = 0.65f
        override fun draw(canvas: Canvas) {
            val save = canvas.save()
            canvas.scale(sizeFactor, sizeFactor, bounds.exactCenterX(), bounds.exactCenterY())
            super.draw(canvas)
            canvas.restoreToCount(save)
        }
    }.apply {
        shape = GradientDrawable.OVAL
        setSize(dp(20), dp(20))
        setColor(Color.WHITE)
        setStroke(dp(2), ruby)
    }
    private val growHandle = ValueAnimator().apply {
        duration = 145
        interpolator = DecelerateInterpolator()
        addUpdateListener {
            handle.sizeFactor = it.animatedValue as Float
            handle.invalidateSelf()
        }
    }
    private fun scrub(active: Boolean) {
        if (scrubbing == active) return
        scrubbing = active
        tick(seek)
        growHandle.cancel()
        growHandle.setFloatValues(handle.sizeFactor, if (active) 1f else 0.65f)
        growHandle.start()
    }
    val seek = SeekBar(context).apply {
        max = 1000
        val progress = ClipDrawable(box(ruby, 2), Gravity.LEFT, ClipDrawable.HORIZONTAL)
        progressDrawable = LayerDrawable(arrayOf(box(0xCD11131C.toInt(), 2, 0x33FFFFFF), progress)).apply {
            setId(0, android.R.id.background)
            setId(1, android.R.id.progress)
            for (index in 0..1) {
                setLayerHeight(index, dp(4))
                setLayerGravity(index, Gravity.CENTER_VERTICAL or Gravity.FILL_HORIZONTAL)
            }
        }
        progressTintList = ColorStateList.valueOf(ruby)
        progressBackgroundTintList = null
        thumbTintList = null
        thumb = handle
        splitTrack = false
        // Observe scrubs without replacing the active engine's SeekBar listener.
        setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> scrub(true)
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> scrub(false)
            }
            false
        }
    }
    private val arc = OnyxStudioArc(context)
    private val caption = text("", 12).apply {
        setTextColor(silver)
        gravity = Gravity.CENTER
        includeFontPadding = false
    }
    val loading = FrameLayout(context).apply {
        translationZ = dp(1).toFloat()
        addView(arc, frame(dp(30), dp(30), Gravity.CENTER))
        addView(caption, frame(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        caption.translationY = dp(48).toFloat()
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    }
    private val toast = text("", 13, semibold).apply {
        visibility = View.GONE
        setPadding(dp(15), dp(7), dp(15), dp(7))
        background = glassSurface(24)
    }
    private val hideToast = Runnable { toast.animate().alpha(0f).setDuration(140).withEndAction { toast.visibility = View.GONE }.start() }
    val settings = FrameLayout(context).apply {
        translationZ = dp(3).toFloat()
        visibility = View.GONE
        setBackgroundColor(0x4207080C)
        setOnClickListener { closeSettings() }
        isFocusable = false
    }
    var host: InlineTrailerHost? = null
    val portrait get() = host?.fullscreen == false
    var awaitingLandscape = false
        private set
    private var sheet: Dialog? = null
    private val safeInsets = Rect()
    private val options = column()
    private val optionsScroll = ScrollView(context).apply {
        isVerticalScrollBarEnabled = false
        addView(options, FrameLayout.LayoutParams(-1, -2))
    }
    private var availableHeight = 0
    private val panel = object : LinearLayout(context) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val available = MeasureSpec.getSize(widthMeasureSpec)
            val width = if (portrait) available else minOf(available, dp(408))
            val limit = MeasureSpec.getSize(heightMeasureSpec)
            val height = if (portrait) minOf(availableHeight, limit) else limit
            // The tab strip, divider and margins are fixed. Give ScrollView
            // a fresh, positive viewport instead of inheriting a wrap-content
            // measurement from the previous orientation or an empty tab.
            val chrome = paddingTop + paddingBottom + dp(44) + dp(10) + dp(1) + dp(6)
            optionsScroll.layoutParams.height = trailerOptionsHeight(height, chrome, dp(48), options.childCount)
            super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(height, MeasureSpec.AT_MOST))
        }
    }.apply {
        orientation = LinearLayout.VERTICAL
        background = glassSurface(24, panel = true)
        setPadding(dp(12), dp(10), dp(12), dp(12))
        isClickable = true
        isFocusable = false
    }
    private val qualityTab = button(text("Quality", 14, semibold))
    private val languageTab = button(text("Language", 14, semibold))
    var controlsShown = true
        private set
    var settingsOpen = false
        private set
    var onQuality: () -> Unit = {}
    var onLanguage: () -> Unit = {}
    var onInteraction: () -> Unit = {}
    private var opener: View = gear
    private var playing = true
    private var busy: String? = null
    private var qualityActive = true

    init {
        applySafeInsets(0, 0, 0, 0)
        // A press originating on chrome belongs to its native button, even
        // if a finger drifts into the parent swipe recognizer after rotation.
        for (control in listOf(back, gear, fit)) {
            control.setOnTouchListener { view, event ->
                if (event.actionMasked == MotionEvent.ACTION_DOWN) view.parent.requestDisallowInterceptTouchEvent(true)
                false
            }
        }
        top.addView(back)
        val titles = column().apply {
            background = glassSurface(18)
            setPadding(dp(14), dp(5), dp(14), dp(5))
            addView(text(title, 16, bold))
            addView(row().apply {
                addView(text("Official Trailer  •  ", 12).apply { setTextColor(silver) })
                addView(qualityBadge)
                addView(languageLabel)
            })
        }
        top.addView(FrameLayout(context).apply {
            setPadding(dp(10), 0, dp(10), 0)
            addView(titles, frame(-2, -2, Gravity.START or Gravity.CENTER_VERTICAL))
        }, weighted())
        top.addView(gear)
        top.addView(fit, LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginStart = dp(8) })
        controls.addView(top, frame(-1, -2, Gravity.TOP))
        val center = row().apply {
            gravity = Gravity.CENTER
            addView(rewind)
            addView(play, LinearLayout.LayoutParams(dp(72), dp(72)).apply { setMargins(dp(54), 0, dp(54), 0) })
            addView(forward)
        }
        // The transport and the independently visible buffering arc share the viewport center.
        controls.addView(center, frame(-1, -2, Gravity.CENTER))
        timeline.addView(elapsed)
        timeline.addView(seek, LinearLayout.LayoutParams(0, dp(44), 1f))
        timeline.addView(remaining)
        controls.addView(timeline, frame(-1, -2, Gravity.BOTTOM))
        controls.addView(toast, frame(-2, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply {topMargin = dp(62)})
        val close = icon('\ue5cd', "Close settings")
        close.setOnClickListener { closeSettings() }
        panel.addView(row().apply {
            for (tab in listOf(qualityTab, languageTab)) {
                tab.gravity = Gravity.CENTER
                tab.background = StateListDrawable().apply {
                    addState(intArrayOf(android.R.attr.state_focused), glassSurface(22, focused = true))
                    addState(intArrayOf(android.R.attr.state_selected), box(0x19FFFFFF, 22, 0x24FFFFFF))
                    addState(intArrayOf(), box(Color.TRANSPARENT, 22))
                }
                addView(tab, LinearLayout.LayoutParams(0, dp(44), 1f))
            }
            addView(close, LinearLayout.LayoutParams(dp(44), dp(44)).apply { marginStart = dp(8) })
        })
        panel.addView(View(context).apply { setBackgroundColor(0x18FFFFFF) },
            LinearLayout.LayoutParams(-1, dp(1)).apply { setMargins(0, dp(10), 0, dp(6)) })
        panel.addView(optionsScroll, LinearLayout.LayoutParams(-1, dp(48)))
        settings.addView(panel, frame(-2, -2, Gravity.CENTER))
        gear.setOnClickListener {openSettings(!restricted, gear)}
        qualityTab.setOnClickListener {openSettings(true, opener)}
        languageTab.setOnClickListener {openSettings(false, opener)}
    }

    private var restrictedCard: View? = null
    val restricted get() = restrictedCard != null

    fun restriction(open: (() -> Unit)?) {
        restrictedCard?.let { controls.removeView(it) }
        restrictedCard = null
        val visible = if (open == null) View.VISIBLE else View.GONE
        (play.parent as View).visibility = visible
        timeline.visibility = visible
        fit.visibility = visible
        qualityBadge.visibility = visible
        if (open == null) return
        buffering(null)
        host?.cover(false)
        showControls(true)
        val card = column().apply {
            gravity = Gravity.CENTER
            background = box(0xF007080C.toInt(), 18, 0x28FFFFFF)
            setPadding(dp(20), dp(14), dp(20), dp(14))
        }
        card.addView(text("Age-Restricted Trailer", 17, bold))
        card.addView(text("YouTube only allows this trailer to play directly in the YouTube app.", 13).apply {
            isSingleLine = false
            gravity = Gravity.CENTER
            setTextColor(silver)
        })
        val watch = button(text("Watch on YouTube", 14, bold), 0xFF801B38.toInt(), 0x44FFFFFF).apply {
            gravity = Gravity.CENTER
            setPadding(dp(18), 0, dp(18), 0)
            setOnClickListener { open() }
        }
        card.addView(watch, LinearLayout.LayoutParams(-2, dp(40)).apply { topMargin = dp(8) })
        controls.addView(card, frame(-2, -2, Gravity.CENTER).apply {setMargins(dp(32), 0, dp(32), 0)})
        restrictedCard = card
        watch.requestFocus()
    }

    fun showSeekSide(side: String?) {
        // Preserve the hit targets and row geometry during repeated seeks.
        rewind.alpha = if (portrait && side == "left") 0f else 1f
        forward.alpha = if (portrait && side == "right") 0f else 1f
    }

    fun updateMode() {
        awaitingLandscape = host?.let { it.fullscreen && !it.landscapeReady } == true
        if (awaitingLandscape) {
            controls.animate().cancel()
            controls.visibility = View.INVISIBLE
            return
        }
        if (controls.visibility == View.INVISIBLE) {
            controls.alpha = 1f
            controls.visibility = View.VISIBLE
        }
        if (portrait) landscapeSeekBubble.visibility = View.GONE
        showSeekSide(null)
        back.text = if (portrait) "\ue5cd" else "\ue5c4"
        back.contentDescription = if (portrait) "Close trailer" else "Back"
        fit.text = if (portrait) "\ue5d0" else "\ue85b"
        fit.contentDescription = if (portrait) "Fullscreen" else "Fit"
        top.getChildAt(1).visibility = if (portrait) View.INVISIBLE else View.VISIBLE
        val size = dp(if (portrait) 56 else 72)
        val gap = dp(if (portrait) 28 else 54)
        play.layoutParams = LinearLayout.LayoutParams(size, size).apply { setMargins(gap, 0, gap, 0) }
        val hitSize = dp(if (portrait) 44 else 48)
        for (control in listOf(back, gear, fit)) {
            control.layoutParams = control.layoutParams.apply { width = hitSize; height = hitSize }
        }
        applySafeInsets(safeInsets.left, safeInsets.top, safeInsets.right, safeInsets.bottom)
        showControls(true)
        onInteraction()
    }

    // Move only the settings panel to a separate window above the SurfaceView.
    // The stage stays attached and the same callbacks own both menus.
    private fun openSheet() {
        val stage = host ?: return
        dismissSheet()
        val location = IntArray(2)
        stage.getLocationOnScreen(location)
        val root = stage.rootView
        val bars = androidx.core.view.ViewCompat.getRootWindowInsets(stage)
            ?.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars())
        availableHeight = (root.height - location[1] - stage.height - (bars?.bottom ?: 0) - dp(8))
            .coerceAtLeast(dp(112))
        settings.removeView(panel)
        panel.background = box(Color.parseColor("#12141B"), 20)
        val dialog = Dialog(context, android.R.style.Theme_Material_NoActionBar)
        sheet = dialog
        dialog.setContentView(panel, ViewGroup.LayoutParams(-1, -2))
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setGravity(Gravity.BOTTOM)
            setDimAmount(0.58f)
            addFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            setWindowAnimations(0)
            setLayout(-1, -2)
        }
        dialog.setCanceledOnTouchOutside(true)
        dialog.setOnCancelListener { closeSettings() }
        dialog.show()
        panel.translationY = dp(120).toFloat()
        panel.alpha = 0f
        panel.animate().translationY(0f).alpha(1f).setInterpolator(DecelerateInterpolator()).setDuration(210).start()
    }

    fun dismissSheet() {
        val dialog = sheet ?: return
        sheet = null
        panel.animate().cancel()
        dialog.dismiss()
        (panel.parent as? ViewGroup)?.removeView(panel)
        panel.translationY = 0f
        panel.alpha = 1f
        panel.background = glassSurface(24, panel = true)
        settings.addView(panel, frame(-2, -2, Gravity.CENTER))
    }

    fun applySafeInsets(left: Int, topInset: Int, right: Int, bottom: Int) {
        safeInsets.set(left, topInset, right, bottom)
        top.setPadding(if (portrait) dp(6) else dp(22) + left, if (portrait) dp(4) else dp(12) + topInset, if (portrait) dp(6) else dp(22) + right, 0)
        timeline.setPadding(if (portrait) dp(12) else dp(22) + left, dp(8), if (portrait) dp(12) else dp(22) + right, if (portrait) 0 else dp(18) + bottom)
        settings.setPadding(dp(20) + left, dp(12) + topInset, dp(20) + right, dp(12) + bottom)
        host?.requestStageLayout()
    }

    fun metadata(resolution: String, lang: String) {
        qualityBadge.text = resolution
        languageLabel.text = "  •  $lang"
    }

    fun playing(value: Boolean) {
        if (playing == value) return
        playing = value
        refreshTransport()
        if (!playing) showControls(true)
        else if (controlsShown) onInteraction()
    }
    private fun refreshTransport() {
        play.text = if (busy != null) "" else if (playing) "\ue034" else "\ue037"
        play.contentDescription = if (playing) "Pause" else "Play"
    }
    fun buffering(message: String?) {
        if (busy == message) return
        if (message == "Loading trailer...") host?.cover(true)
        if (message == "Trailer unavailable") host?.signal("failure")
        busy = message
        caption.text = message
        loading.visibility = if (message != null) View.VISIBLE else View.GONE
        refreshTransport()
    }
    fun showFit(fill: Boolean) {
        fit.text = if (fill) "\ue3c2" else "\ue85b"
        fit.contentDescription = if (fill) "Fill" else "Fit"
        toast.removeCallbacks(hideToast)
        toast.animate().cancel()
        toast.text = if (fill) "Fill Screen" else "Fit to Screen"
        toast.visibility = View.VISIBLE
        toast.alpha = 0f
        toast.scaleX = 0.94f
        toast.scaleY = 0.94f
        toast.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(130).start()
        toast.postDelayed(hideToast, 960)
    }
    fun showControls(show: Boolean) {
        if (awaitingLandscape) return
        if (!show && (!playing || scrubbing || settingsOpen || restricted)) return
        if (controlsShown == show) return
        controlsShown = show
        host?.signal(if (show) "shown" else "hidden")
        controls.animate().cancel()
        if (show) controls.visibility = View.VISIBLE
        if (show && (android.os.Build.VERSION.SDK_INT < 26 || ValueAnimator.areAnimatorsEnabled())) {
            play.animate().cancel()
            play.scaleX = .92f
            play.scaleY = .92f
            play.animate().scaleX(1f).scaleY(1f).setDuration(140).setInterpolator(DecelerateInterpolator()).start()
        }
        controls.animate().alpha(if (show) 1f else 0f)
            .setDuration(220).setInterpolator(DecelerateInterpolator())
            .withEndAction { if (!controlsShown) controls.visibility = View.GONE }.start()
    }
    fun openSettings(forQuality: Boolean, source: View) {
        opener = source
        qualityActive = forQuality
        if (!settingsOpen && portrait) {
            showControls(true)
            openSheet()
        } else if (!settingsOpen) {
            showControls(true)
            settings.animate().cancel()
            settings.visibility = View.VISIBLE
            settings.alpha = 0f
            settings.translationY = dp(12).toFloat()
            settings.animate().alpha(1f).translationY(0f).setDuration(180).start()
            controls.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
        }
        if (!settingsOpen) host?.signal("settings")
        settingsOpen = true
        qualityTab.isSelected = forQuality
        languageTab.isSelected = !forQuality
        qualityTab.setTextColor(if (forQuality) Color.WHITE else 0x85FFFFFF.toInt())
        languageTab.setTextColor(if (forQuality) 0x85FFFFFF.toInt() else Color.WHITE)
        (if (forQuality) qualityTab else languageTab).requestFocus()
        clearRows()
        if (forQuality) onQuality() else onLanguage()
    }
    fun showingQuality() = settingsOpen && qualityActive
    private fun requestOptionsLayout() {
        optionsScroll.requestLayout()
        panel.requestLayout()
        if (sheet == null) {
            settings.requestLayout()
            host?.requestStageLayout()
        }
    }
    fun clearRows() {
        options.removeAllViews()
        optionsScroll.scrollTo(0, 0)
        requestOptionsLayout()
    }
    fun option(label: String, selected: Boolean = false, action: (() -> Unit)? = null) {
        val row = text(label, 14, if (selected) semibold else medium)
        row.isSelected = selected
        row.setTextColor(if (selected) Color.WHITE else 0xC9FFFFFF.toInt())
        row.setPadding(dp(16), dp(13), dp(16), dp(13))
        row.minHeight = dp(48)
        if (selected) {
            val accent = box(ruby, 2).apply { setBounds(0, 0, dp(3), dp(18)) }
            row.compoundDrawablePadding = dp(10)
            row.setCompoundDrawablesRelative(accent, null, null, null)
            row.text = "✓   $label"
        }
        if (action != null) {
            button(row, if (selected) 0x17FFFFFF else 0, if (selected) 0x24FFFFFF else 0)
            row.setOnClickListener { action() }
        }
        options.addView(row)
        requestOptionsLayout()
    }

    // A fading full-screen scrim still consumes touches until it is GONE.
    // Settle it synchronously before moving the same HUD to its next mode.
    fun resetSettingsForRotation() {
        if (settingsOpen) host?.signal("dismissed")
        settingsOpen = false
        settings.animate().cancel()
        settings.visibility = View.GONE
        settings.alpha = 1f
        settings.translationY = 0f
        controls.descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
        dismissSheet()
    }

    fun closeSettings() {
        if (!settingsOpen) return
        settingsOpen = false
        host?.signal("dismissed")
        if (sheet != null) {
            dismissSheet()
            onInteraction()
            return
        }
        settings.animate().alpha(0f).translationY(dp(12).toFloat()).setDuration(135).withEndAction {
            settings.visibility = View.GONE
            controls.descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
            opener.requestFocus()
            onInteraction()
        }.start()
    }
}

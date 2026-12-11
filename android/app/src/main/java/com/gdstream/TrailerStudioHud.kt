package com.gdstream

import android.animation.StateListAnimator
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ClipDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.text.SpannableString
import android.text.TextPaint
import android.text.style.ForegroundColorSpan
import android.text.style.MetricAffectingSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*
import kotlin.math.roundToInt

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
    private fun text(label: String, size: Int = 14, face: Typeface = medium) = TextView(context).apply {
        text = label
        textSize = size.toFloat()
        typeface = face
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER_VERTICAL
        isSingleLine = true
        ellipsize = android.text.TextUtils.TruncateAt.END
    }
    private fun button(view: TextView, fill: Int = Color.TRANSPARENT, stroke: Int = 0): TextView = view.apply {
        isFocusable = true
        background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), box(0x55282A32, 40, Color.WHITE))
            addState(intArrayOf(), box(fill, 40, stroke))
        }
        fun pressScale(value: Float) = AnimatorSet().apply {
            playTogether(ObjectAnimator.ofFloat(view, View.SCALE_X, value), ObjectAnimator.ofFloat(view, View.SCALE_Y, value))
            duration = 125
        }
        stateListAnimator = StateListAnimator().apply {
            addState(intArrayOf(android.R.attr.state_pressed), pressScale(0.95f))
            addState(intArrayOf(), pressScale(1f))
        }
    }
    private fun icon(glyph: Char, name: String, size: Int = 23, diameter: Int = 42, glass: Boolean = false) =
        button(text(glyph.toString(), size, icons), if (glass) 0xAD0F0F14.toInt() else 0, if (glass) 0x29FFFFFF else 0).apply {
            contentDescription = name
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(diameter), dp(diameter))
        }
    private fun row() = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun column() = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private fun weighted() = LinearLayout.LayoutParams(0, -2, 1f)
    private fun frame(width: Int, height: Int, gravity: Int) = FrameLayout.LayoutParams(width, height, gravity)
    val controls = FrameLayout(context).apply {
        background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0xDB000000.toInt(), 0x00000000, 0x00000000, 0xE6000000.toInt()))
    }
    private val top = row()
    private val timeline = row()
    val back = icon('\ue5c4', "Back")
    val gear = icon('\ue8b8', "Settings")
    val fit = icon('\ue85b', "Fit")
    val rewind = icon('\ue059', "Back 10 seconds", 31, 52)
    val play = icon('\ue034', "Pause", 40, 68, true)
    val forward = icon('\ue056', "Forward 10 seconds", 31, 52)
    val qualityBadge = text("Auto", 11, semibold).apply {
        background = box(0xBD161720.toInt(), 6)
        setPadding(dp(6), dp(2), dp(6), dp(2))
    }
    val languageLabel = text("", 12).apply { setTextColor(silver) }
    val elapsed = text("00:00", 12)
    val remaining = text("-00:00", 12)
    val seek = SeekBar(context).apply {
        max = 1000
        val progress = ClipDrawable(box(ruby, 2), Gravity.LEFT, ClipDrawable.HORIZONTAL)
        progressDrawable = LayerDrawable(arrayOf(box(0x47FFFFFF, 2), progress)).apply {
            setId(0, android.R.id.background)
            setId(1, android.R.id.progress)
            for (index in 0..1) {
                setLayerHeight(index, dp(3))
                setLayerGravity(index, Gravity.CENTER_VERTICAL or Gravity.FILL_HORIZONTAL)
            }
        }
        progressTintList = ColorStateList.valueOf(ruby)
        thumb = box(Color.WHITE, 6, 0xFFEF8198.toInt()).apply { setSize(dp(12), dp(12)) }
        thumbTintList = null
    }
    private val arc = OnyxStudioArc(context)
    private val caption = text("", 12).apply {
        setTextColor(silver)
        gravity = Gravity.CENTER
        includeFontPadding = false
    }
    val loading = FrameLayout(context).apply {
        addView(arc, frame(dp(30), dp(30), Gravity.CENTER))
        addView(caption, frame(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        caption.translationY = dp(48).toFloat()
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    }
    private val toast = text("", 13, semibold).apply {
        visibility = View.GONE
        setPadding(dp(15), dp(7), dp(15), dp(7))
        background = box(0xEE0C0D13.toInt(), 24, 0x44444850)
    }
    private val hideToast = Runnable { toast.animate().alpha(0f).setDuration(140).withEndAction { toast.visibility = View.GONE }.start() }
    val settings = column().apply {
        visibility = View.GONE
        setBackgroundColor(0xF008090D.toInt())
        isClickable = true
    }
    private val qualityTab = button(text("Quality", 14, semibold))
    private val languageTab = button(text("Language", 14, semibold))
    private val underline = View(context).apply { setBackgroundColor(Color.WHITE) }
    private val options = column()
    var settingsOpen = false
        private set
    var onQuality: () -> Unit = {}
    var onLanguage: () -> Unit = {}
    var onClose: () -> Unit = {}
    private var opener: View = gear
    private var playing = true
    private var busy: String? = null
    private var qualityActive = true

    init {
        applySafeInsets(0, 0, 0, 0)
        top.addView(back)
        val titles = column().apply { setPadding(dp(12), 0, dp(12), 0) }
        titles.addView(text(title, 17, bold))
        titles.addView(row().apply {
            addView(text("Official Trailer  •  ", 12).apply { setTextColor(silver) })
            addView(qualityBadge)
            addView(languageLabel)
        })
        top.addView(titles, weighted())
        top.addView(gear)
        top.addView(fit)
        controls.addView(top, frame(-1, -2, Gravity.TOP))
        val center = row().apply {
            gravity = Gravity.CENTER
            addView(rewind)
            addView(play, LinearLayout.LayoutParams(dp(68), dp(68)).apply { setMargins(dp(54), 0, dp(54), 0) })
            addView(forward)
        }
        // The transport and the independently visible buffering arc share the viewport center.
        controls.addView(center, frame(-1, -2, Gravity.CENTER))
        elapsed.fontFeatureSettings = "tnum"
        remaining.fontFeatureSettings = "tnum"
        timeline.addView(elapsed)
        timeline.addView(seek, weighted())
        timeline.addView(remaining)
        controls.addView(timeline, frame(-1, -2, Gravity.BOTTOM))
        controls.addView(toast, frame(-2, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply {topMargin = dp(62)})
        val tabs = row()
        for (tab in listOf(qualityTab, languageTab)) {
            tab.gravity = Gravity.CENTER
            tabs.addView(tab, LinearLayout.LayoutParams(dp(112), dp(44)))
        }
        val bar = FrameLayout(context)
        bar.addView(tabs)
        bar.addView(underline, frame(dp(112), dp(2), Gravity.BOTTOM or Gravity.START))
        val close = icon('\ue5cd', "Close settings")
        close.setOnClickListener { closeSettings() }
        settings.addView(row().apply {
            addView(bar, weighted())
            addView(close)
        })
        settings.addView(View(context).apply { setBackgroundColor(0x14FFFFFF) }, LinearLayout.LayoutParams(-1, dp(1)))
        settings.addView(ScrollView(context).apply {
            isVerticalScrollBarEnabled = false
            addView(options)
        })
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

    fun applySafeInsets(left: Int, topInset: Int, right: Int, bottom: Int) {
        top.setPadding(dp(22) + left, dp(12) + topInset, dp(22) + right, 0)
        timeline.setPadding(dp(22) + left, dp(8), dp(22) + right, dp(18) + bottom)
        settings.setPadding(dp(20) + left, dp(12) + topInset, dp(20) + right, dp(12) + bottom)
    }

    fun metadata(resolution: String, lang: String) {
        qualityBadge.text = resolution
        languageLabel.text = "  •  $lang"
    }

    fun playing(value: Boolean) {
        if (playing == value) return
        playing = value
        refreshTransport()
    }
    private fun refreshTransport() {
        play.text = if (busy != null) "" else if (playing) "\ue034" else "\ue037"
        play.contentDescription = if (playing) "Pause" else "Play"
    }
    fun buffering(message: String?) {
        if (busy == message) return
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
        controls.animate().cancel()
        if (show) controls.visibility = View.VISIBLE
        val slide = if (show) 0f else dp(6).toFloat()
        top.animate().translationY(-slide).setDuration(150).start()
        timeline.animate().translationY(slide).setDuration(150).start()
        controls.animate().alpha(if (show) 1f else 0f)
            .setDuration(150).withEndAction {if (!show) controls.visibility = View.GONE}.start()
    }
    fun openSettings(forQuality: Boolean, source: View) {
        opener = source
        qualityActive = forQuality
        if (!settingsOpen) {
            settings.animate().cancel()
            settings.visibility = View.VISIBLE
            settings.alpha = 0f
            settings.translationY = dp(12).toFloat()
            settings.animate().alpha(1f).translationY(0f).setDuration(180).start()
            controls.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
        }
        settingsOpen = true
        qualityTab.isSelected = forQuality
        languageTab.isSelected = !forQuality
        qualityTab.setTextColor(if (forQuality) Color.WHITE else 0x85FFFFFF.toInt())
        languageTab.setTextColor(if (forQuality) 0x85FFFFFF.toInt() else Color.WHITE)
        underline.animate().translationX(if (forQuality) 0f else dp(112).toFloat()).setDuration(160).start()
        (if (forQuality) qualityTab else languageTab).requestFocus()
        options.removeAllViews()
        if (forQuality) onQuality() else onLanguage()
    }
    fun showingQuality() = settingsOpen && qualityActive
    fun clearRows() = options.removeAllViews()
    fun option(label: String, selected: Boolean = false, action: (() -> Unit)? = null) {
        val row = text(if (selected) "✓    $label" else "      $label", 14, if (selected) semibold else medium)
        if (selected) row.text = SpannableString(row.text).apply {
            setSpan(ForegroundColorSpan(Color.WHITE), 0, 1, 0)
        }
        row.setTextColor(if (selected) Color.WHITE else 0xB8FFFFFF.toInt())
        row.setPadding(dp(16), dp(13), dp(16), dp(13))
        if (action != null) {
            button(row, if (selected) 0x17FFFFFF else 0)
            row.setOnClickListener { action() }
        }
        options.addView(row)
    }
    fun closeSettings() {
        if (!settingsOpen) return
        settingsOpen = false
        settings.animate().alpha(0f).translationY(dp(12).toFloat()).setDuration(135).withEndAction {
            settings.visibility = View.GONE
            controls.descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
            opener.requestFocus()
            onClose()
        }.start()
    }
}

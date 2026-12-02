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
    val back = icon('\ue5c4', "Back")
    val gear = icon('\ue8b8', "Settings")
    val fit = icon('\ue85b', "Fit")
    val rewind = icon('\ue059', "Back 10 seconds", 31, 52)
    val play = icon('\ue034', "Pause", 40, 68, true)
    val forward = icon('\ue056', "Forward 10 seconds", 31, 52)
    val language = button(text("Language", 13, semibold))
    val quality = button(text("Quality", 13, semibold))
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
    private val caption = text("", 12).apply { setTextColor(silver) }
    val loading = FrameLayout(context).apply {
        addView(arc, frame(dp(30), dp(30), Gravity.CENTER))
        addView(caption, frame(-2, -2, Gravity.CENTER))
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
        setPadding(dp(20), dp(12), dp(20), dp(12))
        setBackgroundColor(0xF008090D.toInt())
        isClickable = true
    }
    private val qualityTab = button(text("Quality", 14, semibold))
    private val languageTab = button(text("Language", 14, semibold))
    private val underline = View(context).apply { setBackgroundColor(ruby) }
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
        val top = row().apply { setPadding(dp(22), dp(12), dp(22), 0) }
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
        controls.addView(row().apply {
            addView(rewind)
            addView(play, LinearLayout.LayoutParams(dp(68), dp(68)).apply {setMargins(dp(54), 0, dp(54), 0)})
            addView(forward)
        }, frame(-2, -2, Gravity.CENTER))
        val bottom = column().apply {setPadding(dp(22), 0, dp(22), dp(12))}
        elapsed.fontFeatureSettings = "tnum"
        remaining.fontFeatureSettings = "tnum"
        bottom.addView(row().apply {
            addView(elapsed)
            addView(seek, weighted())
            addView(remaining)
        })
        bottom.addView(row().apply {
            for (action in listOf(language, quality)) action.setPadding(dp(6), dp(9), dp(6), dp(9))
            addView(language)
            addView(View(context), weighted())
            addView(quality)
        })
        controls.addView(bottom, frame(-1, -2, Gravity.BOTTOM))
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
        gear.setOnClickListener {openSettings(true, gear)}
        quality.setOnClickListener {openSettings(true, quality)}
        language.setOnClickListener {openSettings(false, language)}
        qualityTab.setOnClickListener {openSettings(true, opener)}
        languageTab.setOnClickListener {openSettings(false, opener)}
    }

    private fun labelAction(view: TextView, glyph: Char, label: String) {
        val content = SpannableString("$glyph   $label")
        content.setSpan(object : MetricAffectingSpan() {
            override fun updateDrawState(paint: TextPaint) = updateMeasureState(paint)
            override fun updateMeasureState(paint: TextPaint) {
                paint.typeface = icons
                paint.textSize = dp(19).toFloat()
            }
        }, 0, 1, 0)
        view.text = content
        view.contentDescription = label
    }

    fun metadata(resolution: String, lang: String, languages: Int) {
        qualityBadge.text = resolution
        languageLabel.text = "  •  $lang"
        labelAction(quality, '\ue024', "Quality • $resolution")
        labelAction(language, '\ue894', if (languages > 1) "$lang ($languages)" else "Language • $lang")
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
        controls.animate().alpha(if (show) 1f else 0f).translationY(if (show) 0f else dp(6).toFloat())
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
        qualityTab.setTextColor(if (forQuality) Color.WHITE else silver)
        languageTab.setTextColor(if (forQuality) silver else Color.WHITE)
        underline.animate().translationX(if (forQuality) 0f else dp(112).toFloat()).setDuration(160).start()
        (if (forQuality) qualityTab else languageTab).requestFocus()
        options.removeAllViews()
        if (forQuality) onQuality() else onLanguage()
    }
    fun showingQuality() = settingsOpen && qualityActive
    fun clearRows() = options.removeAllViews()
    fun option(label: String, selected: Boolean = false, action: (() -> Unit)? = null) {
        val row = text(if (selected) "✓    $label" else "      $label", 14, if (selected) bold else medium)
        if (selected) row.text = SpannableString(row.text).apply {
            setSpan(ForegroundColorSpan(ruby), 0, 1, 0)
        }
        row.setPadding(dp(12), dp(10), dp(12), dp(10))
        if (action != null) {
            button(row, if (selected) 0x20E11D48 else 0)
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

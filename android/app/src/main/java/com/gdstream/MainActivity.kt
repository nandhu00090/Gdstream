package com.gdstream

import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.ViewTreeObserver
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.view.KeyEvent
import android.view.Window
import android.view.WindowManager
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.ReactContext
import com.facebook.react.interfaces.ExtraWindowEventListener
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

internal fun Window.resetPlayerBrightness() {
  attributes = attributes.apply { screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE }
}

private const val OBSIDIAN = 0xFF05060A.toInt()

// Change appearance only. The player owns bar visibility and cutout policy.
@Suppress("DEPRECATION")
private fun Window.applyNavigationStyle() {
  if (Build.VERSION.SDK_INT >= 29) {
    isNavigationBarContrastEnforced = false
  } else {
    navigationBarColor = OBSIDIAN
  }
  WindowCompat.getInsetsController(this, decorView).isAppearanceLightNavigationBars = false
}

class MainActivity : ReactActivity(), ReactInstanceEventListener, ExtraWindowEventListener {
  private var navigationContext: ReactContext? = null
  private val legacyDialogs = mutableMapOf<Window, ViewTreeObserver.OnPreDrawListener>()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.applyNavigationStyle()
    val host = (application as MainApplication).reactHost
    host.addReactInstanceEventListener(this)
    host.currentReactContext?.let(::onReactContextInitialized)
  }

  override fun onReactContextInitialized(context: ReactContext) {
    if (isDestroyed || navigationContext === context) return
    navigationContext?.removeExtraWindowEventListener(this)
    navigationContext = context
    context.addExtraWindowEventListener(this)
  }

  @Suppress("DEPRECATION")
  override fun onExtraWindowCreate(window: Window) {
    window.applyNavigationStyle()
    // RN 0.87 rewrites the dialog bar to white on Android 8–9 in light mode,
    // including on resume and prop updates. Repair only that legacy override.
    if (Build.VERSION.SDK_INT in 26..28 && window !in legacyDialogs) {
      val guard = ViewTreeObserver.OnPreDrawListener {
        if (window.navigationBarColor != OBSIDIAN) window.applyNavigationStyle()
        true
      }
      legacyDialogs[window] = guard
      window.decorView.viewTreeObserver.addOnPreDrawListener(guard)
    }
  }

  override fun onExtraWindowDestroy(window: Window) {
    legacyDialogs.remove(window)?.let { guard ->
      window.decorView.viewTreeObserver.takeIf { it.isAlive }?.removeOnPreDrawListener(guard)
    }
  }

  override fun onDestroy() {
    insetRefresh.cancel()
    (application as MainApplication).reactHost.removeReactInstanceEventListener(this)
    navigationContext?.removeExtraWindowEventListener(this)
    legacyDialogs.keys.toList().forEach(::onExtraWindowDestroy)
    super.onDestroy()
  }

  private var playerActive = false
  private var previousCutoutMode = 0
  private var previousBarBehavior = 0
  private var restoreNavigationBar = true

  internal fun playerWindow(active: Boolean) {
    if (playerActive == active) return
    playerActive = active
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    if (active) {
      restoreNavigationBar = androidx.core.view.ViewCompat.getRootWindowInsets(window.decorView)
        ?.isVisible(WindowInsetsCompat.Type.navigationBars()) != false
      previousBarBehavior = controller.systemBarsBehavior
      if (Build.VERSION.SDK_INT >= 28) {
        previousCutoutMode = window.attributes.layoutInDisplayCutoutMode
        window.attributes = window.attributes.apply {
          layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
      }
      enterPlayerBars()
    } else {
      controller.systemBarsBehavior = previousBarBehavior
      if (restoreNavigationBar) controller.show(WindowInsetsCompat.Type.navigationBars())
      if (Build.VERSION.SDK_INT >= 28) window.attributes = window.attributes.apply { layoutInDisplayCutoutMode = previousCutoutMode }
    }
    refreshPlayerLayout()
  }

  private fun enterPlayerBars() {
    if (!playerActive || (Build.VERSION.SDK_INT >= 26 && isInPictureInPictureMode)) return
    WindowCompat.getInsetsController(window, window.decorView).apply {
      systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      hide(WindowInsetsCompat.Type.systemBars())
    }
  }

  // WindowManager already measures the activity on rotation. Let the surface
  // follow that transaction and request just the final cutout/system bar insets.
  private val insetRefresh by lazy {
    val decor = window.decorView
    ViewportRefresh({ decor.postOnAnimation(it) }, { decor.removeCallbacks(it) }) {
      if (decor.isAttachedToWindow) decor.requestApplyInsets()
    }
  }

  private fun refreshPlayerLayout() = insetRefresh.schedule()

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    if (playerActive) refreshPlayerLayout()
  }

  override fun onPictureInPictureModeChanged(inPip: Boolean, newConfig: Configuration) {
    super.onPictureInPictureModeChanged(inPip, newConfig)
    if (playerActive) {
      if (!inPip) enterPlayerBars()
      refreshPlayerLayout()
    }
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (playerActive && hasFocus) { enterPlayerBars(); refreshPlayerLayout() }
  }

  override fun onNewIntent(intent: android.content.Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }

  override fun onStop() {
    window.resetPlayerBrightness()
    super.onStop()
  }

  override fun getMainComponentName(): String = "Gdstream"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
      if (event.action == KeyEvent.ACTION_DOWN) {
          VideoPlayerModule.sendKeyEvent(event.keyCode, event.action)
      }
      return super.dispatchKeyEvent(event)
  }
}

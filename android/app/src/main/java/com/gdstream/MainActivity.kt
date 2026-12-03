package com.gdstream

import android.content.res.Configuration
import android.os.Build
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.view.KeyEvent
import android.view.Window
import android.view.WindowManager
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

internal fun Window.resetPlayerBrightness() {
  attributes = attributes.apply { screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE }
}

class MainActivity : ReactActivity() {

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

  private fun refreshPlayerLayout() {
    val content = findViewById<android.view.ViewGroup>(android.R.id.content) ?: return
    content.post {
      // Re-measure React's surface with the new window specs, including same-size cutout swaps.
      for (index in 0 until content.childCount) content.getChildAt(index).requestLayout()
      content.requestLayout()
      content.requestApplyInsets()
    }
  }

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

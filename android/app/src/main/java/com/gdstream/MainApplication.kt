package com.gdstream

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(0, OnyxImagePackage())
          add(VideoPlayerPackage())
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        },
    )
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    val heap = Runtime.getRuntime()
    val pressure = level != android.content.ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN
    if (pressure) {
      SecurityVaultModule.evictIsoChunks()
      VideoPlayerModule.trimSubtitleMemory()
    }
    DebugLogger.logDeferred("MEMORY_TRIM", "level=$level evicted=$pressure heapUsed=${heap.totalMemory() - heap.freeMemory()} heapMax=${heap.maxMemory()}")
  }

  override fun onCreate() {
    super.onCreate()
    DebugLogger.initialize(this)
    runCatching { OnyxNotifications.register(this) }
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      try {
        DebugLogger.crash(thread, error)
      } finally {
        previous?.uncaughtException(thread, error)
      }
    }
    val tmdb = TmdbAccess(BuildConfig.TMDB_PROXY_HOST)
    com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
      com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder()
          .addInterceptor(tmdb)
          .addNetworkInterceptor(tmdb.redirectGuard)
          .addNetworkInterceptor(WorkerAccess.interceptor).build()
    }
    loadReactNative(this)
  }
}

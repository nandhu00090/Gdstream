package com.gdstream

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class VideoPlayerPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
        return listOf(
            AppUpdaterModule(reactContext),
            PlaybackNotificationModule(reactContext),
            DebugClipboardModule(reactContext),
            IntroSoundModule(reactContext),
            OnyxHapticsModule(reactContext),
            VideoPlayerModule(reactContext),
            SubtitleFileModule(reactContext),
            DownloadEngineModule(reactContext),
            MediaInfoModule(reactContext),
            HeroAmbientModule(reactContext),
            HeroTextDetectorModule(reactContext),
            SecurityVaultModule(reactContext)
        )
    }

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
        return listOf(MpvVideoViewManager(), PlayerViewportManager(), StudioArcManager(), OnyxTrailerPlayerManager(), InlineTrailerManager())
    }
}

package com.gdstream

import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import com.facebook.imageformat.DefaultImageFormats
import com.facebook.imagepipeline.cache.MemoryCacheParams
import com.facebook.imagepipeline.common.ImageDecodeOptions
import com.facebook.imagepipeline.core.DownsampleMode
import com.facebook.imagepipeline.core.ImagePipelineFactory
import com.facebook.imagepipeline.decoder.DefaultImageDecoder
import com.facebook.imagepipeline.decoder.ImageDecoder
import com.facebook.imagepipeline.decoder.ImageDecoderConfig
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.modules.fresco.FrescoModule

internal fun bitmapBudget(heapMiB: Int, lowRam: Boolean): Int {
    val heap = heapMiB * 1024L * 1024
    return (if (lowRam) minOf(heap / 6, 24L shl 20)
            else minOf(heap * 3 / 10, 96L shl 20)).toInt()
}

// Supply RN's eager Fresco module with the original authenticated network fetcher
// and lifecycle. Only JPEGs are opaque by definition (logos retain their alpha).
internal class OnyxImagePackage : BaseReactPackage() {
    override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
        mapOf(FrescoModule.NAME to ReactModuleInfo(FrescoModule.NAME, FrescoModule::class.java.name,
            canOverrideExistingModule = true, needsEagerInit = true, isCxxModule = false, isTurboModule = true))
    }

    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? {
        if (name != FrescoModule.NAME) return null
        val memory = reactContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val cap = bitmapBudget(minOf(memory.memoryClass, (Runtime.getRuntime().maxMemory() shr 20).toInt()),
            memory.isLowRamDevice)
        // Access the platform decoder only after Fresco initializes its factory.
        val decoder by lazy { DefaultImageDecoder(null, ImagePipelineFactory.getInstance().platformDecoder, null) }
        val jpeg = ImageDecoder { image, length, quality, options ->
            val opaque = ImageDecodeOptions.newBuilder().setFrom(options)
                .setBitmapConfig(Bitmap.Config.RGB_565).build()
            decoder.decode(image, length, quality, opaque)
        }
        val config = FrescoModule.getDefaultConfigBuilder(reactContext)
            .setBitmapMemoryCacheParamsSupplier {
                MemoryCacheParams(cap, 384, cap, 384, minOf(cap, 8 shl 20))
            }
            .setDownsampleMode(DownsampleMode.ALWAYS)
            .setImageDecoderConfig(ImageDecoderConfig.newBuilder().overrideDecoder(DefaultImageFormats.JPEG, jpeg).build())
            .build()
        return FrescoModule(reactContext, true, config)
    }
}

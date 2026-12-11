package com.gdstream

import android.graphics.BitmapFactory
import android.net.Uri
import androidx.palette.graphics.Palette
import com.facebook.common.memory.PooledByteBuffer
import com.facebook.common.memory.PooledByteBufferInputStream
import com.facebook.datasource.DataSources
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.request.ImageRequest
import com.facebook.imagepipeline.request.ImageRequestBuilder
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit

class HeroAmbientModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val worker = Executors.newSingleThreadExecutor()

    override fun getName() = "HeroAmbient"

    @ReactMethod
    fun sample(uri: String, promise: Promise) {
        try {
            worker.execute {
                val color = try { readColor(uri) } catch (_: Exception) { null } catch (_: OutOfMemoryError) { null }
                promise.resolve(color)
            }
        } catch (_: RejectedExecutionException) {
            promise.resolve(null)
        }
    }

    // JS awaits Image.prefetch for this exact URI. Read Fresco's encoded cache without
    // another network request or decoding a full-size background bitmap.
    private fun readColor(uri: String): String? {
        val request = ImageRequestBuilder.newBuilderWithSource(Uri.parse(uri))
            .setLowestPermittedRequestLevel(ImageRequest.RequestLevel.DISK_CACHE).build()
        val source = Fresco.getImagePipeline().fetchEncodedImage(request, null)
        return try {
            DataSources.waitForFinalResult(source, 3, TimeUnit.SECONDS)?.use { paletteColor(it.get()) }
        } finally {
            source.close()
        }
    }

    private fun paletteColor(bytes: PooledByteBuffer): String? {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        PooledByteBufferInputStream(bytes).use { BitmapFactory.decodeStream(it, null, options) }
        if (options.outWidth <= 0 || options.outHeight <= 0) return null
        options.inJustDecodeBounds = false
        options.inSampleSize = 1
        while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize > 96) options.inSampleSize *= 2
        val bitmap = PooledByteBufferInputStream(bytes).use { BitmapFactory.decodeStream(it, null, options) } ?: return null
        return try {
            val palette = Palette.from(bitmap).maximumColorCount(12).generate()
            val swatch = palette.vibrantSwatch ?: palette.mutedSwatch ?: palette.dominantSwatch ?: return null
            String.format(Locale.ROOT, "#%06X", swatch.rgb and 0xffffff)
        } finally {
            bitmap.recycle()
        }
    }

    override fun invalidate() {
        worker.shutdown()
        super.invalidate()
    }
}

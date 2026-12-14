package com.gdstream

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.cache.DefaultCacheKeyFactory
import com.facebook.imagepipeline.request.ImageRequest
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit

class HeroTextDetectorModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val worker = Executors.newSingleThreadExecutor()
    private val http = OkHttpClient.Builder().addInterceptor(TmdbAccess(BuildConfig.TMDB_PROXY_HOST))
        .callTimeout(5, TimeUnit.SECONDS).followRedirects(false).build()
    private var recognizer: TextRecognizer? = null
    @Volatile private var closed = false

    override fun getName() = "HeroTextDetector"

    @ReactMethod
    fun detectTextInImage(imageUrl: String, promise: Promise) {
        try {
            worker.execute {
                val result = try {
                    check(!closed)
                    val image = bitmap(imageUrl)
                    try {
                        val client = recognizer ?: TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).also { recognizer = it }
                        val text = Tasks.await(client.process(InputImage.fromBitmap(image, 0)))
                        val blocks = Arguments.createArray()
                        var maxHeight = 0
                        for (block in text.textBlocks) {
                            blocks.pushString(block.text)
                            // A paragraph of small credits can be tall. Measure individual lines of type.
                            for (line in block.lines) maxHeight = maxOf(maxHeight, line.boundingBox?.height() ?: 0)
                        }
                        Arguments.createMap().apply {
                            putBoolean("complete", true)
                            putBoolean("hasText", text.textBlocks.isNotEmpty())
                            putArray("blocks", blocks)
                            putDouble("maxTextHeightRatio", maxHeight.toDouble() / image.height)
                        }
                    } finally {
                        image.recycle()
                    }
                } catch (_: Exception) {
                    unavailable()
                } catch (_: OutOfMemoryError) {
                    unavailable()
                } catch (_: LinkageError) {
                    unavailable()
                }
                promise.resolve(result)
            }
        } catch (_: RejectedExecutionException) {
            promise.resolve(unavailable())
        }
    }

    private fun unavailable() = Arguments.createMap().apply {
        putBoolean("complete", false)
        putBoolean("hasText", false)
        putArray("blocks", Arguments.createArray())
        putDouble("maxTextHeightRatio", 0.0)
    }

    private fun readImage(stream: InputStream): ByteArray = stream.use {
        val bytes = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (true) {
            val count = it.read(buffer)
            if (count < 0) break
            require(bytes.size() + count <= 4 * 1024 * 1024)
            bytes.write(buffer, 0, count)
        }
        bytes.toByteArray()
    }

    private fun bitmap(url: String): Bitmap {
        val request = Request.Builder().url(url).build()
        require(request.url.isHttps && request.url.host == BuildConfig.TMDB_PROXY_HOST &&
            request.url.port == 443 && request.url.toUri().rawUserInfo == null && request.url.encodedPath.startsWith("/t/p/"))
        // A backdrop already in React Native's image disk cache can also be scanned offline.
        val cached = try {
            val key = DefaultCacheKeyFactory.getInstance().getEncodedCacheKey(checkNotNull(ImageRequest.fromUri(url)), null)
            Fresco.getImagePipelineFactory().mainFileCache.getResource(key)?.openStream()?.let(::readImage)
        } catch (_: Exception) {
            null
        }
        val bytes = cached ?: http.newCall(request).execute().use { response ->
            check(response.isSuccessful)
            readImage(checkNotNull(response.body).byteStream())
        }
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        require(options.outWidth > 0 && options.outHeight > 0)
        val longest = maxOf(options.outWidth, options.outHeight)
        options.inJustDecodeBounds = false
        options.inSampleSize = 1
        while (longest / options.inSampleSize >= 1280) options.inSampleSize *= 2
        val sampled = checkNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options))
        val size = maxOf(sampled.width, sampled.height)
        if (size <= 640) return sampled
        return try {
            Bitmap.createScaledBitmap(sampled, maxOf(1, sampled.width * 640 / size), maxOf(1, sampled.height * 640 / size), true)
        } finally {
            sampled.recycle()
        }
    }

    override fun invalidate() {
        closed = true
        if (!worker.isShutdown) {
            worker.execute { recognizer?.close() }
            worker.shutdown()
        }
        super.invalidate()
    }
}

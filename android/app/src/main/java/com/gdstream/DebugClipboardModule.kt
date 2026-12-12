package com.gdstream

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

class DebugClipProvider : FileProvider()

class DebugClipboardModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "DebugClipboard"

    @ReactMethod
    fun setDebugModeEnabled(enabled: Boolean, promise: Promise) {
        try {
            DebugLogger.setEnabled(enabled)
            promise.resolve(enabled)
        } catch (error: Exception) {
            DebugLogger.setEnabled(false)
            promise.reject("DEBUG_MODE", "Could not change debug mode", error)
        }
    }

    override fun invalidate() {
        DebugLogger.setEnabled(false)
        super.invalidate()
    }

    @ReactMethod
    fun copyAll(promise: Promise) {
        var snapshot: File? = null
        try {
            val text = DebugLogger.snapshot()
            if (text.isEmpty()) {
                promise.resolve(false)
                return
            }
            val label = "Onyx debug logs"
            val directory = File(context.cacheDir, "debug-clipboard")
            // Keep large clips below Android's Binder transaction limit. Text editors
            // can read the complete UTF-8 snapshot through ClipData.Item.coerceToText.
            val clip = if (text.length <= 64 * 1024) ClipData.newPlainText(label, text) else {
                directory.mkdirs()
                val file = File.createTempFile("onyx-", ".txt", directory)
                snapshot = file
                file.writeText(text)
                val uri = FileProvider.getUriForFile(context, context.packageName + ".debugclipboard", file)
                ClipData.newUri(context.contentResolver, label, uri)
            }
            if (Build.VERSION.SDK_INT >= 33) {
                clip.description.extras = PersistableBundle().apply {
                    putBoolean(android.content.ClipDescription.EXTRA_IS_SENSITIVE, true)
                }
            }
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(clip)
            directory.listFiles()?.filter { it != snapshot }?.forEach { it.delete() }
            promise.resolve(true)
        } catch (error: Exception) {
            snapshot?.delete()
            promise.reject("DEBUG_LOG_COPY", "Could not copy debug logs", error)
        }
    }
}

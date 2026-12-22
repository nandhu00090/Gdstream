package com.gdstream

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.BaseColumns
import android.provider.MediaStore
import java.io.File
import java.io.RandomAccessFile
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/** A bounded current-session log; APP_BOOT invalidates the export append cursor. */
internal class DebugLogStore(private val file: File) {
    private var generation = 0L
    data class Snapshot(val text: String, val generation: Long)
    @Synchronized fun append(tag: String, message: String) {
        file.parentFile?.mkdirs()
        if (tag == "APP_BOOT") { file.writeText(""); generation++ }
        val timestamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US).format(Date())
        // Bound individual messages too; use byte lengths so non-ASCII names cannot exceed 2 MiB.
        val line = "[$timestamp] [${LogRedactor.redact(tag)}] ${LogRedactor.redact(message).take(16 * 1024)}\n".toByteArray(Charsets.UTF_8)
        if (file.length() + line.size > 2 * 1024 * 1024) {
            val old = file.readBytes()
            var from = (old.size - 1024 * 1024).coerceAtLeast(0)
            while (from < old.size && old[from] != 10.toByte()) from++
            file.writeBytes(old.copyOfRange(minOf(from + 1, old.size), old.size))
            generation++
        }
        file.appendBytes(line)
    }
    // A dying process must not rotate/read a multi-MiB file or wait for the export worker.
    @Synchronized fun appendCrash(message: String) {
        file.parentFile?.mkdirs()
        val timestamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US).format(Date())
        java.io.FileOutputStream(file, true).use { out ->
            out.write("[$timestamp] [APP_CRASH] ${LogRedactor.redact(message)}\n".toByteArray(Charsets.UTF_8))
            out.fd.sync()
        }
    }
    @Synchronized fun snapshot(): String = if (file.exists()) file.readText() else ""
    @Synchronized fun recent(): String {
        if (!file.exists()) return ""
        return RandomAccessFile(file, "r").use { log ->
            val start = (log.length() - 16 * 1024).coerceAtLeast(0)
            val bytes = ByteArray((log.length() - start).toInt())
            log.seek(start)
            log.readFully(bytes)
            val text = bytes.toString(Charsets.UTF_8)
            LogRedactor.redact(if (start == 0L) text else text.substringAfter('\n', ""))
        }
    }
    @Synchronized fun capture(): Snapshot = Snapshot(snapshot(), generation)
}

/** All native and JS diagnostics share this file, including cache hits and background playback. */
internal object DebugLogger {
    private val exporter = Executors.newSingleThreadScheduledExecutor { task ->
        Thread(task, "GDStreamDebugExport").apply { isDaemon = true }
    }
    @Volatile private var store: DebugLogStore? = null
    private val deferredSlots = java.util.concurrent.Semaphore(64)

    // Audio and UI callbacks must never wait for the file lock, rotation or export.
    // Bound diagnostic backlog and drop queued events when the session changes.
    fun logDeferred(tag: String, message: String) {
        val session = store ?: return
        if (!deferredSlots.tryAcquire()) return
        exporter.execute {
            try {
                synchronized(this) { if (store === session) log(tag, message) }
            } finally { deferredSlots.release() }
        }
    }
    private var crashMarker: File? = null
    private var export: ((String, Boolean) -> Unit)? = null
    private var exportedStore: DebugLogStore? = null
    private var exportedGeneration = -1L
    private var exportedChars = 0
    private const val ENABLED = "debugModeEnabled"
    private var bootLogged = false
    private var application: Context? = null
    private val exportGate = Any()
    private var scheduled: ScheduledFuture<*>? = null
    private var revision = 0L

    @Synchronized fun attach(logStore: DebugLogStore, mirror: (String, Boolean) -> Unit = { _, _ -> }) {
        scheduled?.cancel(false)
        scheduled = null
        bootLogged = false
        store = logStore
        export = mirror
        exportedStore = null
        exportedChars = 0
    }

    @Synchronized fun initialize(context: Context) {
        // MainApplication calls this before React starts. Later service and
        // bridge initialization must not open or truncate the same log again.
        if (application != null) return
        val app = context.applicationContext ?: context
        application = app
        try {
            if (store == null && preferences(app).getBoolean(ENABLED, false)) openSession(app)
        } catch (error: Exception) {
            android.util.Log.e("GDStreamDebugLogger", "Cannot restore debug mode", error)
        }
    }

    private fun preferences(context: Context) =
        context.getSharedPreferences("onyx_diagnostics", Context.MODE_PRIVATE)

    @Synchronized fun isEnabled() = store != null

    // Keep provider I/O off the logger monitor. Disabling acknowledges only
    // after an in-flight write has closed. A queued task cannot cross sessions.
    fun setEnabled(enabled: Boolean) {
        synchronized(exportGate) {
            synchronized(this) {
                val app = checkNotNull(application)
                // Explicit Exit can kill the process immediately after this call.
                // Commit on the native module thread before acknowledging the toggle.
                check(preferences(app).edit().putBoolean(ENABLED, enabled).commit())
                if (enabled == (store != null)) return
                if (enabled) {
                    openSession(app)
                } else {
                    scheduled?.cancel(false)
                    scheduled = null
                    store = null
                    crashMarker = null
                    export = null
                    exportedStore = null
                }
            }
        }
    }

    private fun openSession(context: Context) {
        // The private log survives a denied/unavailable Downloads provider. MediaStore I/O never
        // runs on a proxy worker or while it owns an upstream semaphore permit.
        val directory = checkNotNull(context.filesDir)
        crashMarker = File(directory, "last_player_crash.txt")
        var target: Uri? = null
        attach(DebugLogStore(File(directory, "gdstream_debug.log.txt"))) { text, append ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = context.contentResolver
                val collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI
                try {
                    if (target == null) {
                        resolver.query(collection, arrayOf(BaseColumns._ID),
                            "${MediaStore.MediaColumns.DISPLAY_NAME} LIKE ? AND ${MediaStore.MediaColumns.RELATIVE_PATH} LIKE ?",
                            arrayOf("gdstream_debug.log%", "%GDStream%"), null)?.use { cursor ->
                            if (cursor.moveToFirst()) target = ContentUris.withAppendedId(collection, cursor.getLong(0))
                        }
                        if (target == null) target = resolver.insert(collection, ContentValues().apply {
                            put(MediaStore.MediaColumns.DISPLAY_NAME, "gdstream_debug.log.txt")
                            put(MediaStore.MediaColumns.MIME_TYPE, "text/plain")
                            put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/GDStream")
                        })
                    }
                    val uri = target ?: throw java.io.IOException("Downloads provider returned no log URI")
                    val output = resolver.openOutputStream(uri, if (append) "wa" else "wt") ?: throw java.io.IOException("Cannot open exported debug log")
                    output.use { it.write(text.toByteArray(Charsets.UTF_8)) }
                } catch (error: Exception) { target = null; throw error }
            } else {
                @Suppress("DEPRECATION")
                val directory = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "GDStream")
                directory.mkdirs()
                val file = File(directory, "gdstream_debug.log.txt")
                if (append) file.appendText(text) else file.writeText(text)
            }
        }
        log("APP_BOOT", "Debug Mode Enabled")
    }

    fun recent(): String = synchronized(this) { store }?.recent().orEmpty()
    // Also protect clipboard snapshots of logs from an earlier app version.
    fun snapshot(): String = LogRedactor.redact(synchronized(this) { store }?.snapshot().orEmpty())

    fun crash(thread: Thread, error: Throwable) {
        val active = synchronized(this) { store } ?: return
        val detail = try {
            LogRedactor.redact(buildString {
                append(System.currentTimeMillis()).append(" thread=").append(thread.name)
                append(' ').append(error.javaClass.name).append(": ").append(LogRedactor.redact(error.message.orEmpty()).take(512))
                error.stackTrace.take(8).forEach { append("\n    at ").append(it) }
            })
        } catch (_: OutOfMemoryError) { error.javaClass.name }
        // APP_BOOT replaces the session log. Preserve the same stack for replay after restart.
        try {
            crashMarker?.outputStream()?.use { out ->
                out.write(detail.toByteArray(Charsets.UTF_8))
                out.fd.sync()
            }
        } finally {
            active.appendCrash(detail)
        }
    }

    @Synchronized fun log(tag: String, message: String) {
        if (tag == "ISO_UPSTREAM_PROGRESS") return // Ignore old bridge/plugin per-read progress calls too.
        val active = store ?: return
        try {
            // The native engine also reports APP_BOOT asynchronously. Only
            // the first boot event may reset the file and replay a crash.
            val event = if (tag == "APP_BOOT" && bootLogged) "ENGINE_READY" else tag
            active.append(event, message)
            if (event == "APP_BOOT") bootLogged = true
            if (event == "APP_BOOT") crashMarker?.takeIf { it.isFile }?.let {
                active.append("APP_CRASH", "previous process: ${it.readText()}")
                it.delete()
            }
            revision++
            if (scheduled == null) scheduleExport()
        } catch (error: Exception) {
            android.util.Log.e("GDStreamDebugLogger", "Cannot persist diagnostic event")
        }
    }

    private fun scheduleExport(delayMs: Long = 500) {
        val session = store ?: return
        scheduled = exporter.schedule({ flushExport(session) }, delayMs, TimeUnit.MILLISECONDS)
    }

    private fun flushExport(session: DebugLogStore) {
        val start = synchronized(this) {
            if (store !== session) return
            revision
        }
        var failed = false
        try {
            val data = session.capture()
            synchronized(exportGate) {
                val writer = synchronized(this) {
                    if (store !== session) return
                    export ?: return
                }
                val offset = if (exportedStore === session && exportedGeneration == data.generation &&
                    exportedChars <= data.text.length) exportedChars else 0
                writer(LogRedactor.redact(data.text.substring(offset)), offset > 0)
                exportedStore = session
                exportedGeneration = data.generation
                exportedChars = data.text.length
            }
        } catch (error: Exception) {
            failed = true
            synchronized(this) {
                if (store === session) {
                    exportedStore = null
                    try { session.append("DEBUG_EXPORT_ERR", isoFailureDetails(error)) } catch (_: Exception) { }
                }
            }
        } finally {
            synchronized(this) {
                if (store === session) {
                    scheduled = null
                    if (failed) scheduleExport(30_000) else if (revision != start) scheduleExport()
                }
            }
        }
    }
}

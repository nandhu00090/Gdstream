package com.gdstream

import android.app.DownloadManager
import android.app.NotificationManager
import java.lang.ref.WeakReference
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Environment
import android.os.StrictMode
import android.os.SystemClock
import android.util.AtomicFile
import android.provider.DocumentsContract
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.net.Socket
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.function.BooleanSupplier
import javax.net.SocketFactory
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request

class DownloadEngineModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        @Volatile internal var current: WeakReference<DownloadEngineModule>? = null
            private set
        @JvmStatic
        @Volatile
        var activeDownloadCount: Int = 0
    }

    private class DownloadTask(
        val id: String,
        val fileName: String,
        val title: String,
        val poster: String,
        var url: String,
        val filePath: String,
        var status: String,
        val state: DownloadTransfer.State = DownloadTransfer.State()
    ) {
        val noticeKey = downloadNoticeKey(id)
        @Volatile var noticeValid = false
        val totalBytes get() = state.total
        val downloadedBytes get() = state.bytes
        val threadsCount get() = state.workers
        var speedBytesPerSec = 0L
        var speed = DownloadTransfer.Speed()
        var run: DownloadTransfer? = null
    }

    private class DownloadSockets(private val delegate: SocketFactory = SocketFactory.getDefault()) : SocketFactory() {
        // OkHttp connects this socket after creation. Request the larger receive window
        // before the handshake, leaving larger platform defaults and OEM limits intact.
        override fun createSocket(): Socket = delegate.createSocket().apply {
            try {
                if (receiveBufferSize < 1024 * 1024) receiveBufferSize = 1024 * 1024
            } catch (_: IOException) {
                // The platform can still connect with its default buffer.
            } catch (_: SecurityException) {
                // Some devices restrict socket options.
            }
        }

        override fun createSocket(host: String, port: Int) = delegate.createSocket(host, port)
        override fun createSocket(host: InetAddress, port: Int) = delegate.createSocket(host, port)
        override fun createSocket(host: String, port: Int, local: InetAddress, localPort: Int) =
            delegate.createSocket(host, port, local, localPort)
        override fun createSocket(host: InetAddress, port: Int, local: InetAddress, localPort: Int) =
            delegate.createSocket(host, port, local, localPort)
    }

    private val client = OkHttpClient.Builder()
        .protocols(listOf(Protocol.HTTP_1_1))
        .socketFactory(DownloadSockets())
        .dispatcher(Dispatcher().apply { maxRequestsPerHost = 16 })
        .connectionPool(ConnectionPool(16, 5, TimeUnit.MINUTES))
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(18, TimeUnit.SECONDS)
        .addNetworkInterceptor(WorkerAccess.interceptor)
        .build()

    // Only the control queue mutates task membership/status or publishes snapshots.
    private val tasks = linkedMapOf<String, DownloadTask>()
    private val control = Executors.newSingleThreadScheduledExecutor()
    private val workerPool = Executors.newCachedThreadPool()
    private var ticker: ScheduledFuture<*>? = null
    private val stateFile by lazy { AtomicFile(File(reactContext.filesDir, "gdstream_downloads_v1.json")) }

    init {
        control.execute { loadSavedTasks() }
        current = WeakReference(this)
    }

    override fun getName(): String = "DownloadEngine"

    private fun sanitizeFileName(raw: String): String {
        val forbidden = "/:*?<>|"
        val sb = StringBuilder(raw.length)
        for (ch in raw) {
            if (forbidden.indexOf(ch) >= 0 || ch.code == 92 || ch.code == 34) {
                sb.append('_')
            } else {
                sb.append(ch)
            }
        }
        return sb.toString()
    }

    private fun formatShortBytes(bytes: Long): String {
        if (bytes <= 0L) return "0 MB"
        val mb = bytes / (1024.0 * 1024.0)
        return if (mb >= 1024.0) {
            String.format(Locale.US, "%.2f GB", mb / 1024.0)
        } else {
            String.format(Locale.US, "%.1f MB", mb)
        }
    }

    private val notifications get() = reactContext.getSystemService(NotificationManager::class.java)
    private var lastNotice = 0L
    private var primaryKey: String? = null

    private fun clearNotice(task: DownloadTask) {
        task.noticeValid = false
        runCatching { notifications?.cancel(task.noticeKey, OnyxNotifications.DOWNLOAD) }
    }

    private fun progressNotice(task: DownloadTask, primary: Boolean, paused: Boolean = false) {
        val total = task.totalBytes
        val done = task.downloadedBytes.get()
        val pct = if (total > 0L) ((done * 100L) / total).toInt().coerceIn(0, 100) else -1
        val text = listOfNotNull(
            if (pct >= 0) "$pct%" else null,
            if (!paused) formatShortBytes(task.speedBytesPerSec) + "/s" else null,
            if (total > 0) formatShortBytes(total - done) + " left" else formatShortBytes(done)
        ).joinToString(" • ")
        if (primary) DownloadForegroundService.updateService(reactContext, task.noticeKey, task.title, text, pct)
        else runCatching {
            notifications?.notify(task.noticeKey, OnyxNotifications.DOWNLOAD,
                downloadProgress(reactContext, task.noticeKey, task.title, text, pct, paused))
        }
    }

    private fun syncForegroundService(force: Boolean) {
        val now = SystemClock.elapsedRealtime()
        if (!force && now - lastNotice < 1000L) return
        lastNotice = now
        val activeTasks = tasks.values.filter { it.status == "downloading" }
        activeDownloadCount = activeTasks.size
        if (activeTasks.isEmpty()) {
            primaryKey = null
            DownloadForegroundService.stopService(reactContext)
            return
        }
        activeTasks.forEachIndexed { index, task ->
            if (index == 0 && primaryKey != task.noticeKey) {
                clearNotice(task) // Remove any secondary progress card when promoted to foreground.
                primaryKey = task.noticeKey
            }
            progressNotice(task, index == 0)
        }
    }

    private fun finishedNotice(task: DownloadTask, completed: Boolean) {
        clearNotice(task)
        if (!WorkerAccess.authenticated) return
        if (completed) {
            task.noticeValid = true
            OnyxNotifications.title(reactContext, task.noticeKey, task.title, "Saved on device", task.poster, true) { task.noticeValid }
        } else {
            val card = OnyxNotifications.builder(reactContext, NoticeChannel.COMPLETE)
                .setContentTitle("Download failed").setContentText(noticeText(task.title, "Open Downloads"))
                .setContentIntent(OnyxNotifications.open(reactContext, "downloads")).setAutoCancel(true)
                .addAction(0, "Resume", OnyxNotifications.open(reactContext, "resume", task.noticeKey)).build()
            notifications?.notify(task.noticeKey, OnyxNotifications.DOWNLOAD, card)
        }
    }

    private fun getPublicDownloadDir(): File {
        val pubDownload = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        val gdDir = File(pubDownload, "GDStream")
        if (gdDir.exists() || gdDir.mkdirs()) {
            return gdDir
        }
        val pubMovies = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
        val movieDir = File(pubMovies, "GDStream")
        if (movieDir.exists() || movieDir.mkdirs()) {
            return movieDir
        }
        val fallback = File(reactContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "GDStream")
        fallback.mkdirs()
        return fallback
    }

    @ReactMethod
    fun openDownloadFolder(promise: Promise) {
        try {
            val dir = getPublicDownloadDir()
            dir.mkdirs()

            val docUri = DocumentsContract.buildDocumentUri(
                "com.android.externalstorage.documents",
                "primary:Download/GDStream"
            )

            try {
                val docIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(docUri, DocumentsContract.Document.MIME_TYPE_DIR)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    putExtra(DocumentsContract.EXTRA_INITIAL_URI, docUri)
                }
                reactContext.startActivity(docIntent)
                promise.resolve(true)
                return
            } catch (_: Exception) {}

            try {
                val builder = StrictMode.VmPolicy.Builder()
                StrictMode.setVmPolicy(builder.build())
                val folderIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(Uri.fromFile(dir), "resource/folder")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(folderIntent)
                promise.resolve(true)
                return
            } catch (_: Exception) {}

            val dlIntent = Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(dlIntent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("ERROR", e.message)
        }
    }

    private fun guessMimeType(fileName: String): String {
        val lower = fileName.lowercase()
        return when {
            lower.endsWith(".mp4") || lower.endsWith(".m4v") -> "video/mp4"
            lower.endsWith(".mkv") -> "video/x-matroska"
            lower.endsWith(".webm") -> "video/webm"
            lower.endsWith(".avi") -> "video/x-msvideo"
            else -> "video/*"
        }
    }

    private fun scanMediaFile(filePath: String, fileName: String) {
        try {
            MediaScannerConnection.scanFile(
                reactContext,
                arrayOf(filePath),
                arrayOf(guessMimeType(fileName)),
                null
            )
        } catch (_: Exception) {}
    }

    private fun persistTasks() {
        try {
            val arr = JSONArray()
            for (task in tasks.values) {
                val obj = JSONObject().apply {
                    put("id", task.id)
                    put("fileName", task.fileName)
                    put("title", task.title)
                    put("poster", task.poster)
                    put("url", if (ArchiveProxyStreams.streamId(task.url) != null) ProxyAccess.path(task.url, null) else task.url)
                    put("filePath", task.filePath)
                    put("status", if (task.status == "downloading") "paused" else task.status)
                    synchronized(task.state) {
                        put("totalBytes", task.totalBytes)
                        put("etag", task.state.etag)
                        put("downloadedBytes", task.downloadedBytes.get())
                        put("threadsCount", task.threadsCount)
                        val chunks = JSONArray()
                        for (c in task.state.chunks) {
                            chunks.put(JSONObject().apply {
                                put("index", c.index)
                                put("start", c.start)
                                put("current", c.current)
                                put("end", c.end)
                            })
                        }
                        put("chunks", chunks)
                    }
                }
                arr.put(obj)
            }
            val stream = stateFile.startWrite()
            try {
                stream.write(arr.toString().toByteArray())
                stateFile.finishWrite(stream)
            } catch (e: Exception) {
                stateFile.failWrite(stream)
                throw e
            }
        } catch (_: Exception) {}
    }

    private fun loadSavedTasks() {
        try {
            val arr = JSONArray(String(stateFile.readFully(), Charsets.UTF_8))
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val id = obj.optString("id")
                val filePath = obj.optString("filePath")
                if (id.isEmpty()) continue

                val state = DownloadTransfer.State()
                val chunkArr = obj.optJSONArray("chunks")
                if (chunkArr != null) {
                    for (j in 0 until chunkArr.length()) {
                        val cObj = chunkArr.getJSONObject(j)
                        state.chunks.add(
                            DownloadTransfer.Chunk(
                                cObj.optInt("index", j),
                                cObj.optLong("start", 0L),
                                cObj.optLong("current", 0L),
                                cObj.optLong("end", 0L)
                            )
                        )
                    }
                }

                var status = obj.optString("status", "paused")
                if (status == "downloading") status = "paused"

                val task = DownloadTask(
                    id = id,
                    fileName = obj.optString("fileName", id),
                    title = obj.optString("title", id),
                    poster = obj.optString("poster", ""),
                    url = obj.optString("url", ""),
                    filePath = filePath,
                    status = status,
                    state = state.apply {
                        total = obj.optLong("totalBytes", 0L)
                        etag = obj.optString("etag").takeIf { it.isNotEmpty() }
                        bytes.set(obj.optLong("downloadedBytes", 0L))
                        workers = obj.optInt("threadsCount", 1)
                    }
                )
                tasks[id] = task
            }
        } catch (_: Exception) {}
    }

    private fun taskToMap(task: DownloadTask): WritableMap {
        val total = task.totalBytes
        val done = task.downloadedBytes.get().coerceAtMost(if (total > 0) total else Long.MAX_VALUE)
        val progress = if (total > 0) (done.toDouble() / total.toDouble()) * 100.0 else 0.0
        return Arguments.createMap().apply {
            putString("id", task.id)
            putString("noticeKey", task.noticeKey)
            putString("fileName", task.fileName)
            putString("title", task.title)
            putString("poster", task.poster)
            putString("url", task.url)
            putString("filePath", task.filePath)
            putDouble("totalBytes", total.toDouble())
            putDouble("downloadedBytes", done.toDouble())
            putDouble("speedBytesPerSec", task.speedBytesPerSec.toDouble())
            putDouble("progress", progress.coerceIn(0.0, 100.0))
            putString("status", task.status)
            putInt("threadsCount", task.threadsCount)
        }
    }

    private fun buildAllTasksArray(): WritableArray {
        val array = Arguments.createArray()
        for (task in tasks.values) {
            array.pushMap(taskToMap(task))
        }
        return array
    }

    private fun emitUpdate() {
        try {
            if (reactContext.hasActiveReactInstance()) {
                reactContext
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("onDownloadUpdate", buildAllTasksArray())
            }
        } catch (_: Exception) {}
    }

    private fun publish(forceNotice: Boolean = false) {
        syncForegroundService(forceNotice)
        emitUpdate()
    }

    private fun changed() {
        if (tasks.values.none { it.status == "downloading" }) {
            ticker?.cancel(false)
            ticker = null
        } else if (ticker == null) {
            // One clock for the entire bridge and notification, independent of worker count.
            val period = DownloadTransfer.TICK_MS.toLong()
            var lastSave = SystemClock.elapsedRealtime()
            ticker = control.scheduleWithFixedDelay({
                val now = SystemClock.elapsedRealtime()
                for (task in tasks.values) {
                    if (task.status == "downloading") {
                        task.speedBytesPerSec = task.speed.sample(now, task.downloadedBytes.get())
                    }
                }
                publish()
                if (now - lastSave >= 3000) {
                    persistTasks()
                    lastSave = now
                }
            }, period, period, TimeUnit.MILLISECONDS)
        }
        publish(forceNotice = true)
        persistTasks()
    }

    private fun dispatch(promise: Promise, action: () -> Any?) {
        control.execute {
            try {
                promise.resolve(action())
            } catch (e: Exception) {
                promise.reject("DOWNLOAD_ERROR", e.message, e)
            }
        }
    }

    // Called on the background control queue, never from a progress tick.
    private fun localFile(path: String): File? = when {
        path.startsWith("file://") -> Uri.parse(path).path?.let(::File)
        path.startsWith("/") -> File(path)
        else -> null
    }

    private fun readable(path: String): Boolean {
        return try {
            if (path.startsWith("content://")) {
                reactContext.contentResolver.openAssetFileDescriptor(Uri.parse(path), "r")?.use { fd ->
                    val length = fd.length
                    if (length >= 0) length > 0 else fd.createInputStream().use { it.read() != -1 }
                } == true
            } else {
                val file = localFile(path) ?: return false
                file.isFile && file.canRead() && file.length() > 0
            }
        } catch (_: Exception) {
            // A provider can also revoke access. Recheck missing records on the next pass.
            false
        }
    }

    // A null path refreshes the registry. A specific path also guards direct
    // playback from a local history entry even after its registry row was removed.
    private fun reconcile(path: String?): Boolean {
        var available: Boolean? = null
        var dirty = false
        for (task in tasks.values) {
            if (path != null && task.filePath != path && "file://${task.filePath}" != path) continue
            if (task.status != "completed" && task.status != "missing") {
                if (path != null) return false
                continue
            }
            available = readable(task.filePath)
            val status = if (available) "completed" else "missing"
            if (task.status != status) {
                if (!available) clearNotice(task)
                task.status = status
                dirty = true
            }
        }
        if (dirty) {
            persistTasks()
            emitUpdate()
        }
        return path == null || (available ?: readable(path))
    }

    @ReactMethod
    fun getDownloads(promise: Promise) = dispatch(promise) {
        reconcile(null)
        buildAllTasksArray()
    }

    @ReactMethod
    fun reconcileDownloads(path: String?, promise: Promise) = dispatch(promise) { reconcile(path) }

    // A completed checkpoint describes a full file. Never reuse its byte
    // counters or offsets for a replacement download.
    private fun restartMissing(task: DownloadTask, url: String): DownloadTask {
        if (reconcile(task.filePath)) return task
        val target = localFile(task.filePath) ?: File(getPublicDownloadDir(), sanitizeFileName(task.fileName))
        check(!target.exists() || (target.isFile && target.length() == 0L)) {
            "Download destination already exists"
        }
        val replacement = DownloadTask(task.id, task.fileName, task.title, task.poster, url, target.absolutePath, "paused")
        tasks[task.id] = replacement
        launch(replacement)
        return replacement
    }

    @ReactMethod
    fun removeMissingDownload(id: String, promise: Promise) = dispatch(promise) {
        // A stale Remove tap must never delete a file that has since returned.
        if (tasks[id]?.status == "missing") {
            tasks.remove(id)
            changed()
        }
        true
    }

    @ReactMethod
    fun startDownload(url: String, fileName: String, title: String, poster: String?, promise: Promise) =
        dispatch(promise) {
            val safeName = sanitizeFileName(fileName)
            val task = tasks.getOrPut(safeName) {
                DownloadTask(safeName, safeName, title.ifEmpty { safeName }, poster ?: "", url,
                    File(getPublicDownloadDir(), safeName).absolutePath, "paused")
            }
            if (task.status == "missing") return@dispatch taskToMap(restartMissing(task, url))
            if (task.status != "downloading") {
                task.url = url
                launch(task)
            }
            taskToMap(task)
        }

    private fun pause(task: DownloadTask) {
        task.run?.cancel()
        task.run = null
        task.status = "paused"
        task.speedBytesPerSec = 0L
    }

    internal fun pauseForSignOut() {
        control.execute {
            val active = tasks.values.filter { it.status == "downloading" }
            if (active.isNotEmpty()) {
                active.forEach(::pause)
                changed()
            }
        }
    }

    @ReactMethod
    fun pauseDownload(id: String, promise: Promise) = dispatch(promise) {
        tasks[id]?.let {
            if (it.status == "downloading") {
                pause(it)
                changed()
                progressNotice(it, false, paused = true)
            }
            taskToMap(it)
        }
    }

    @ReactMethod
    fun redownload(id: String, promise: Promise) = dispatch(promise) {
        tasks[id]?.takeIf { it.status == "missing" }?.let { taskToMap(restartMissing(it, it.url)) }
    }

    @ReactMethod
    fun resumeDownload(id: String, promise: Promise) {
        control.execute {
            val task = tasks[id]
            if (task == null) {
                promise.reject("NOT_FOUND", "Download task not found")
            } else {
                if (task.status == "paused" || task.status == "error") launch(task)
                promise.resolve(taskToMap(task))
            }
        }
    }

    @ReactMethod
    fun deleteDownload(id: String, promise: Promise) = dispatch(promise) {
        removeTask(id)
        true
    }

    private fun removeTask(id: String) {
        tasks.remove(id)?.let { task ->
            clearNotice(task)
            task.run?.cancel()
            task.run = null
            try {
                File(task.filePath).delete()
                scanMediaFile(task.filePath, task.fileName)
            } finally {
                changed()
            }
        }
    }

    // Re-check status on the same serialized queue as completion. A delayed Cancel
    // must never delete a completed file or restart another download.
    internal fun controlFromNotice(route: NoticeRoute, paused: Boolean, finish: () -> Unit) {
        control.execute {
            try {
                if (!WorkerAccess.authenticated) return@execute
                val task = tasks.values.singleOrNull { it.noticeKey == route.target } ?: return@execute
                if (!route.acceptsTransfer(task.status, paused)) return@execute
                when (route.kind) {
                    "pause" -> {
                        pause(task)
                        changed()
                        progressNotice(task, false, paused = true)
                    }
                    "resume" -> launch(task)
                    "cancel" -> removeTask(task.id)
                }
            } catch (_: Exception) {
                // A stale task or a closed session cannot be resumed.
            } finally { finish() }
        }
    }

    private fun launch(task: DownloadTask) {
        clearNotice(task)
        val source = HttpSource(task.url)
        val transfer = DownloadTransfer(source, task.state)
        task.run = transfer
        task.status = "downloading"
        task.speedBytesPerSec = 0
        task.speed = DownloadTransfer.Speed().apply {
            sample(SystemClock.elapsedRealtime(), task.downloadedBytes.get())
        }
        changed()
        workerPool.execute {
            val target = File(task.filePath)
            var completed = false
            try {
                // Wait for any cancelled writers to drain before a rapid resume.
                synchronized(task) {
                    target.parentFile?.mkdirs()
                    val offline = task.url.substringBefore('#').endsWith("?offline=m2ts")
                    transfer.run(target, offline, workerPool)
                }
                completed = true
            } catch (_: Exception) {
                // Preserve the last written cursors for Resume.
            } finally {
                source.lease.close()
                control.execute finish@{
                    // Pausing publishes immediately. Checkpoint again after the final
                    // partial buffers drain, unless a newer transfer owns the task.
                    if (task.run == null && task.status == "paused" && tasks[task.id] === task) persistTasks()
                    if (task.run !== transfer) return@finish
                    task.run = null
                    task.speedBytesPerSec = 0
                    task.status = if (completed) "completed" else "error"
                    changed()
                    runCatching { finishedNotice(task, completed) }
                    if (completed) scanMediaFile(task.filePath, task.fileName)
                }
            }
        }
    }

    private inner class HttpSource(private val originalUrl: String) : DownloadTransfer.Source {
        val lease = ProxyAccess.Download()
        private val calls = ConcurrentHashMap.newKeySet<Call>()

        override fun open(range: String?, ifMatch: String?, cancelled: BooleanSupplier): DownloadTransfer.Reply {
            // Resolve from the original URL each time. Never retain a signed redirect.
            val request = Request.Builder().url(SecurityVaultModule.downloadUrl(originalUrl, lease))
                .header("User-Agent", "Mozilla/5.0 (Linux; Android 14; GDStream/2.0)")
                .header("Accept-Encoding", "identity")
                .apply {
                    if (range != null) header("Range", range)
                    if (ifMatch != null) header("If-Match", ifMatch)
                }.build()
            val call = client.newCall(request)
            calls.add(call)
            try {
                // Pause can race a slow URL resolution before the call was registered.
                if (cancelled.asBoolean) throw IOException("Download stopped")
                val response = call.execute()
                val body = response.body ?: run {
                    response.close()
                    throw IOException("Missing download body")
                }
                return DownloadTransfer.Reply(response.code, body.contentLength(),
                    response.header("Content-Range"), response.header("ETag"), body.byteStream()) {
                    calls.remove(call)
                    response.close()
                }
            } catch (e: Exception) {
                calls.remove(call)
                throw e
            }
        }

        override fun cancel() {
            calls.forEach { it.cancel() }
        }
    }
}

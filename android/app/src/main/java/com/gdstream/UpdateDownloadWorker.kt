package com.gdstream

import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.SystemClock
import androidx.core.app.NotificationManagerCompat
import androidx.work.Data
import androidx.work.ForegroundInfo
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.io.RandomAccessFile
import java.util.concurrent.*
import okhttp3.Response
import okhttp3.Call
import okhttp3.Request
import java.io.File
import java.io.IOException

internal class ApkTransfer {
    private val calls = ConcurrentHashMap.newKeySet<Call>()
    fun cancel() = calls.forEach { it.cancel() }

    private fun <T> request(url: String, range: String?, active: () -> Boolean, consume: (Response) -> T): T {
        val builder = Request.Builder().url(url).header("Accept-Encoding", "identity")
        if (range != null) builder.header("Range", "bytes=$range")
        val call = UpdateRepo.http.newCall(builder.build())
        calls.add(call)
        try {
            if (!active() || Thread.currentThread().isInterrupted) throw IOException("Download cancelled")
            return call.execute().use(consume)
        } finally { calls.remove(call) }
    }

    private class RangeUnsupported : IOException()
    fun download(release: UpdateRelease, part: File, active: () -> Boolean, progress: (Long) -> Unit) {
        fun copy(response: Response, start: Long, length: Long) {
            val body = response.body ?: throw IOException("Empty update")
            if (body.contentLength() >= 0 && body.contentLength() != length) throw IOException("APK size changed")
            RandomAccessFile(part, "rw").use { output ->
                output.seek(start)
                val input = body.byteStream()
                val buffer = ByteArray(128 * 1024)
                var remaining = length
                while (remaining > 0 && active() && !Thread.currentThread().isInterrupted) {
                    val n = input.read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
                    if (n < 1) break
                    output.write(buffer, 0, n)
                    remaining -= n
                    progress(n.toLong())
                }
                if (remaining != 0L || input.read() != -1) throw IOException("Incomplete update")
            }
        }
        RandomAccessFile(part, "rw").use { it.setLength(release.size) }
        var cdn = release.url
        var complete = false
        val parallel = request(release.url, "0-0", active) { response ->
            cdn = response.request.url.toString()
            if (response.code == 200) { copy(response, 0, release.size); complete = true }
            response.code == 206 && response.header("Accept-Ranges").equals("bytes", true) &&
                response.body?.contentLength() == 1L && response.header("Content-Range") == "bytes 0-0/${release.size}"
        }
        if (complete) return
        if (parallel) {
            val lanes = minOf(4L, release.size).toInt()
            val pool = Executors.newFixedThreadPool(lanes)
            val jobs = ExecutorCompletionService<Unit>(pool)
            try {
                repeat(lanes) { lane ->
                    val first = release.size * lane / lanes
                    val end = release.size * (lane + 1) / lanes - 1
                    jobs.submit(Callable {
                        request(cdn, "$first-$end", active) { response ->
                            if (response.code == 200 || response.code == 416) throw RangeUnsupported()
                            if (response.code != 206 || response.header("Content-Range") != "bytes $first-$end/${release.size}")
                                throw IOException("Invalid APK range response")
                            copy(response, first, end - first + 1)
                        }
                    })
                }
                repeat(lanes) { jobs.take().get() }
                return
            } catch (e: ExecutionException) {
                if (e.cause !is RangeUnsupported) throw IOException("Update download interrupted", e.cause)
            } finally {
                pool.shutdownNow()
                cancel()
                if (!pool.awaitTermination(50, TimeUnit.SECONDS)) throw IOException("Update download interrupted")
            }
            progress(0)
        }
        request(release.url, null, active) { response ->
            if (response.code != 200) throw IOException("APK download failed (HTTP ${response.code})")
            copy(response, 0, release.size)
        }
    }

}

class UpdateDownloadWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    private val transfer = ApkTransfer()
    override fun onStopped() { transfer.cancel(); super.onStopped() }

    override fun doWork(): Result {
        val ctx = applicationContext
        val prefs = UpdateRepo.prefs(ctx)
        val release = UpdateRelease.restore(prefs.getString("transferRelease", null)) ?: return Result.failure()
        fun ownsDownload() = !isStopped && prefs.getString("workId", null) == id.toString() && prefs.getString("cancelId", null) != id.toString()
        val apk = UpdateRepo.apk(ctx)
        val dir = checkNotNull(apk.parentFile)
        val part = File(dir, "$id.partial.apk")
        try {
            if (!ownsDownload()) return Result.failure()
            dir.mkdirs()
            dir.listFiles()?.filter { it.name.endsWith(".partial.apk") && it != part }?.forEach { it.delete() }
            apk.delete()
            val first = UpdateNotifications.progress(ctx, release.version, 0)
            val foreground = if (Build.VERSION.SDK_INT >= 29)
                ForegroundInfo(UpdateNotifications.TRANSFER, first, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                else ForegroundInfo(UpdateNotifications.TRANSFER, first)
            setForegroundAsync(foreground).get()
            val lock = Any()
            var count = 0L
            var last = SystemClock.elapsedRealtime()
            var previous = 0L
            var lastNotice = 0L
            transfer.download(release, part, ::ownsDownload) { delta ->
                synchronized(lock) {
                    if (delta == 0L) { count = 0; previous = 0 } else count += delta
                    val now = SystemClock.elapsedRealtime()
                    if (now - last >= 140 || count == release.size) {
                        val percent = (count * 100 / release.size).toInt()
                        val speed = (count - previous) * 1000 / (now - last).coerceAtLeast(1)
                        setProgressAsync(Data.Builder().putInt("percent", percent).putLong("downloadedBytes", count)
                            .putLong("speed", speed).putLong("totalBytes", release.size).build())
                        previous = count
                        last = now
                        if (now - lastNotice >= 1200) {
                            try { NotificationManagerCompat.from(ctx).notify(UpdateNotifications.TRANSFER,
                                UpdateNotifications.progress(ctx, release.version, percent)) } catch (_: SecurityException) {}
                            lastNotice = now
                        }
                    }
                }
            }
            UpdateRepo.verify(ctx, part, release)
            if (!ownsDownload()) return Result.failure()
            if (!part.renameTo(apk)) throw IOException("Could not save the verified APK")
            prefs.edit().putString("installStage", "pending").commit()
            runCatching { UpdateNotifications.offer(ctx, release, downloaded = true) }
            return Result.success()
        } catch (e: Exception) {
            return Result.failure(Data.Builder().putString("error", e.message?.take(250) ?: "Update download failed").build())
        } finally { transfer.cancel(); part.delete() }
    }
}

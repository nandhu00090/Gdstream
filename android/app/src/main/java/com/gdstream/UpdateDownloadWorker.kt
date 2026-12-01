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
import okhttp3.Call
import okhttp3.Request
import java.io.File
import java.io.IOException

class UpdateDownloadWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    @Volatile private var call: Call? = null
    override fun onStopped() { call?.cancel(); super.onStopped() }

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
            val download = UpdateRepo.http.newCall(Request.Builder().url(release.url).build())
            call = download
            if (!ownsDownload()) { download.cancel(); return Result.failure() }
            download.execute().use { response ->
                if (!response.isSuccessful) throw IOException("APK download failed (HTTP " + response.code + ")")
                val body = checkNotNull(response.body)
                if (body.contentLength() >= 0 && body.contentLength() != release.size) throw IOException("APK size changed")
                var count = 0L
                var last = 0L
                var lastNotice = 0L
                body.byteStream().use { input -> part.outputStream().buffered().use { output ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        if (!ownsDownload()) throw IOException("Download cancelled")
                        val n = input.read(buf)
                        if (n < 0) break
                        count += n
                        if (count > release.size) throw IOException("Download exceeded the release size")
                        output.write(buf, 0, n)
                        val now = SystemClock.elapsedRealtime()
                        if (now - last >= 350 || count == release.size) {
                            val percent = (count * 100 / release.size).toInt()
                            setProgressAsync(Data.Builder().putInt("percent", percent).putLong("downloadedBytes", count)
                                .putLong("totalBytes", release.size).build()).get()
                            if (now - lastNotice >= 1200) {
                                val notification = UpdateNotifications.progress(ctx, release.version, percent)
                                try { NotificationManagerCompat.from(ctx).notify(UpdateNotifications.TRANSFER, notification) }
                                catch (_: SecurityException) { /* Permission is optional for installation. */ }
                                lastNotice = now
                            }
                            last = now
                        }
                    }
                } }
            }
            UpdateRepo.verify(ctx, part, release)
            if (!ownsDownload()) return Result.failure()
            if (!part.renameTo(apk)) throw IOException("Could not save the verified APK")
            prefs.edit().putString("installStage", "pending").commit()
            runCatching { UpdateNotifications.offer(ctx, release, downloaded = true) }
            return Result.success()
        } catch (e: Exception) {
            return Result.failure(Data.Builder().putString("error", e.message?.take(250) ?: "Update download failed").build())
        } finally { call = null; part.delete() }
    }
}

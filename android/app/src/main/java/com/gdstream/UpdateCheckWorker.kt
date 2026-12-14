package com.gdstream

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.*
import java.util.concurrent.TimeUnit

internal object UpdateNotifications {
    const val DISMISS_OFFER = "com.gdstream.action.DISMISS_UPDATE_OFFER"
    const val OFFER = 6110
    const val TRANSFER = 6111
    private fun builder(ctx: Context, progress: Boolean) =
        OnyxNotifications.builder(ctx, NoticeChannel.UPDATES, silent = progress)
            .setSubText("App update").setContentIntent(OnyxNotifications.open(ctx, "update"))

    @Synchronized fun offer(ctx: Context, release: UpdateRelease, downloaded: Boolean = false): Boolean {
        val prefs = UpdateRepo.prefs(ctx)
        if (!downloaded && prefs.getString("notified", null) == release.version) return false
        val manager = NotificationManagerCompat.from(ctx)
        if (!manager.areNotificationsEnabled()) return false
        val title = "Onyx v${release.version} " + if (downloaded) "ready to install" else "available"
        val highlights = updateBulletLines(release.notes).map { noticeText(it, "") }.filter { it.isNotBlank() }
        val summary = if (downloaded) "Your download is ready to install." else "A new Onyx release is available."
        val expanded = NotificationCompat.InboxStyle().setBigContentTitle(title)
        if (highlights.isEmpty()) expanded.addLine(summary)
        else {
            highlights.forEach { expanded.addLine(it) }
            expanded.setSummaryText(summary)
        }
        val later = PendingIntent.getBroadcast(ctx, OFFER, Intent(ctx, UpdateInstallReceiver::class.java).setAction(DISMISS_OFFER),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = builder(ctx, false).setContentTitle(title).setContentText(summary).setStyle(expanded)
            .setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true)
            .addAction(R.drawable.ic_update_status, if (downloaded) "Install Update" else "View / Update",
                OnyxNotifications.open(ctx, if (downloaded) "install" else "update"))
            .addAction(0, "Later", later).build()
        if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(NoticeChannel.UPDATES.id)?.importance == NotificationManager.IMPORTANCE_NONE) return false
        return try {
            manager.notify(OFFER, notification)
            prefs.edit().putString("notified", release.version).apply()
            true
        } catch (_: SecurityException) { false }
    }

    fun progress(ctx: Context, version: String, percent: Int): Notification = builder(ctx, true)
        .setContentTitle("Downloading Onyx v$version").setContentText("$percent% downloaded")
        .setProgress(100, percent, false).setOnlyAlertOnce(true).setSilent(true).setOngoing(true).build()
}

class UpdateCheckWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result = try {
        val ctx = applicationContext
        val release = UpdateRepo.latest()
        if (release != null && UpdateVersions.compare(release.version, UpdateRepo.installed(ctx).versionName.orEmpty()) > 0) {
            UpdateNotifications.offer(ctx, release)
        }
        Result.success()
    } catch (_: Exception) { if (runAttemptCount < 2) Result.retry() else Result.failure() }

    companion object {
        fun schedule(ctx: Context) {
            val job = PeriodicWorkRequest.Builder(UpdateCheckWorker::class.java, 6, TimeUnit.HOURS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("release-check", ExistingPeriodicWorkPolicy.KEEP, job)
        }
    }
}

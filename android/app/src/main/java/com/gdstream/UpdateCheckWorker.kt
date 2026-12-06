package com.gdstream

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.*
import java.util.UUID
import java.util.concurrent.TimeUnit

internal object UpdateNotifications {
    const val DISMISS_OFFER = "com.gdstream.action.DISMISS_UPDATE_OFFER"
    const val OFFER = 6110
    const val TRANSFER = 6111
    private const val UPDATES = "gdstream_updates"
    private const val PROGRESS = "gdstream_update_downloads"

    @Synchronized private fun proof(ctx: Context): String {
        val prefs = UpdateRepo.prefs(ctx)
        return prefs.getString("notificationKey", null) ?: UUID.randomUUID().toString().also {
            prefs.edit().putString("notificationKey", it).commit()
        }
    }

    fun fromNotification(ctx: Context, intent: Intent?) = intent?.getBooleanExtra("openUpdateModal", false) == true &&
        intent.getStringExtra("updateKey") == proof(ctx)

    private fun open(ctx: Context, start: Boolean): PendingIntent {
        val intent = Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("openUpdateModal", true).putExtra("autoStartDownload", start).putExtra("updateKey", proof(ctx))
        return PendingIntent.getActivity(ctx, if (start) 6121 else 6120, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun builder(ctx: Context, progress: Boolean): NotificationCompat.Builder {
        val channel = if (progress) PROGRESS else UPDATES
        if (Build.VERSION.SDK_INT >= 26) {
            val importance = if (progress) NotificationManager.IMPORTANCE_LOW else NotificationManager.IMPORTANCE_HIGH
            ctx.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
                NotificationChannel(channel, if (progress) "Update downloads" else "Onyx releases", importance))
        }
        return NotificationCompat.Builder(ctx, channel).setSmallIcon(R.drawable.ic_update_status)
            .setColor(Color.rgb(170, 68, 96)).setSubText("App Update").setContentIntent(open(ctx, false))
    }

    fun offer(ctx: Context, release: UpdateRelease, downloaded: Boolean = false): Boolean {
        val manager = NotificationManagerCompat.from(ctx)
        if (!manager.areNotificationsEnabled()) return false
        val title = "Onyx v${release.version} Ready"
        val highlights = updateBulletLines(release.notes)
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
            .addAction(R.drawable.ic_update_status, if (downloaded) "Install Now" else "Update Now", open(ctx, true))
            .addAction(0, "Later", later).build()
        if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(UPDATES)?.importance == NotificationManager.IMPORTANCE_NONE) return false
        return try { manager.notify(OFFER, notification); true } catch (_: SecurityException) { false }
    }

    fun progress(ctx: Context, version: String, percent: Int): Notification = builder(ctx, true)
        .setContentTitle("Downloading Onyx v$version").setContentText("$percent% downloaded")
        .setProgress(100, percent, false).setOnlyAlertOnce(true).setSilent(true).setOngoing(true).build()
}

class UpdateCheckWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result = try {
        val ctx = applicationContext
        val release = UpdateRepo.latest()
        val prefs = UpdateRepo.prefs(ctx)
        if (release != null && UpdateVersions.compare(release.version, UpdateRepo.installed(ctx).versionName.orEmpty()) > 0 &&
            prefs.getString("notified", null) != release.version && UpdateNotifications.offer(ctx, release)) {
            prefs.edit().putString("notified", release.version).apply()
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

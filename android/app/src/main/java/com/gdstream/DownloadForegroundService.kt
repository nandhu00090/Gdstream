package com.gdstream

import android.app.Notification
import android.content.BroadcastReceiver
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat

class DownloadForegroundService : Service() {

    companion object {
        private const val NOTIFICATION_ID = 8801

        fun updateService(context: Context, key: String, title: String, subtitle: String, progress: Int) {
            try {
                val intent = Intent(context, DownloadForegroundService::class.java).apply {
                    action = "ACTION_UPDATE"
                    putExtra("key", key)
                    putExtra("title", noticeText(title, "Onyx download"))
                    putExtra("subtitle", subtitle)
                    putExtra("progress", progress)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Exception) {}
        }

        fun stopService(context: Context) {
            try {
                val intent = Intent(context, DownloadForegroundService::class.java)
                context.stopService(intent)
            } catch (_: Exception) {}
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onCreate() {
        super.onCreate()
        acquireLocks()
    }

    private fun acquireLocks() {
        try {
            if (wakeLock?.isHeld != true) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "GDStream::TurboDownloadWakeLock"
                ).apply {
                    setReferenceCounted(false)
                    acquire(6 * 60 * 60 * 1000L) // Up to 6 hours continuous download lock
                }
            }
        } catch (_: Exception) {}
        try {
            if (wifiLock?.isHeld != true) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
                // Low latency mode only takes effect with the screen on and the app visible.
                @Suppress("DEPRECATION")
                wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "GDStream::TurboWifiLock").apply {
                    setReferenceCounted(false)
                    acquire()
                }
            }
        } catch (_: Exception) {}
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
            wakeLock = null
        } catch (_: Exception) {}
        try {
            if (wifiLock?.isHeld == true) wifiLock?.release()
            wifiLock = null
        } catch (_: Exception) {}
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val title = intent?.getStringExtra("title") ?: "Downloading Movie..."
        val subtitle = intent?.getStringExtra("subtitle") ?: "Running in background"
        val progress = intent?.getIntExtra("progress", 0) ?: 0

        val notification = downloadProgress(this, intent?.getStringExtra("key").orEmpty(), title, subtitle, progress)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (_: Exception) {}

        // A restarted service would have no in-process workers to release its locks.
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        try {
            super.onDestroy()
        } finally {
            releaseLocks()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null
}

internal fun downloadProgress(ctx: Context, key: String, title: String, text: String, percent: Int,
                             paused: Boolean = false): Notification {
    fun action(kind: String): PendingIntent {
        if (paused) return OnyxNotifications.open(ctx, kind, key)
        val intent = Intent(ctx, DownloadActionReceiver::class.java).setAction(NoticeRoute(kind, key).action)
        return PendingIntent.getBroadcast(ctx, 0, intent, OnyxNotifications.FLAGS)
    }
    return OnyxNotifications.builder(ctx, NoticeChannel.PROGRESS)
        .setContentTitle(noticeText(title, "Onyx download")).setContentText(text)
        .setSubText(if (paused) "Paused" else "Downloading")
        .setCategory(NotificationCompat.CATEGORY_PROGRESS)
        .setProgress(100, percent.coerceIn(0, 100), percent < 0)
        .setContentIntent(OnyxNotifications.open(ctx, "downloads")).setOngoing(!paused)
        .apply {
            if (paused) addAction(android.R.drawable.ic_media_play, "Resume", action("resume"))
            else addAction(android.R.drawable.ic_media_pause, "Pause", action("pause"))
        }.addAction(0, "Cancel", action("cancel")).build()
}

class DownloadActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val route = NoticeRoute.parse(intent.action) ?: return
        val engine = DownloadEngineModule.current?.get() ?: return
        val result = goAsync()
        engine.controlFromNotice(route, false) { result.finish() }
    }
}

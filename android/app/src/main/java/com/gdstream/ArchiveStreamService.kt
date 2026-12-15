package com.gdstream

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

/** Separate from downloads: a completed download must never stop an external player's proxy. */
class ArchiveStreamService : Service() {
    companion object {
        private const val NOTIFICATION = 8802
        private const val OWNER = "generation"
        fun start(context: Context, generation: Long) {
            DebugLogger.log("ARCHIVE_BRIDGE_START", "Starting mediaPlayback foreground service")
            val intent = Intent(context, ArchiveStreamService::class.java).putExtra(OWNER, generation)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
        }
        fun setAppForeground(value: Boolean) {
            DebugLogger.log("ARCHIVE_BRIDGE_ACTIVITY", "appForeground=$value; active streams retain bridge")
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var owner = 0L
    private var lastStart = 0
    private val checkIdle = object : Runnable {
        override fun run() {
            val bridge = ArchiveProxyStreams.external
            if (bridge == null || bridge.generation != owner || bridge.lifetime.canStop()) {
                shutdown()
                return
            }
            WorkerAccess.session.heartbeat()
            handler.postDelayed(this, 1000)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStart = startId
        val requested = intent?.getLongExtra(OWNER, 0L) ?: 0L
        if (intent?.action == "STOP" || requested != ArchiveProxyStreams.external?.generation) {
            if (owner == 0L || owner == requested) shutdown()
            return START_NOT_STICKY
        }
        owner = requested
        handler.removeCallbacks(checkIdle)
        DebugLogger.initialize(applicationContext)
        try {
            val stop = PendingIntent.getService(this, owner.toInt(), Intent(this, ArchiveStreamService::class.java)
                .putExtra(OWNER, owner).setAction("STOP"), OnyxNotifications.FLAGS)
            val notification = OnyxNotifications.builder(this, NoticeChannel.PLAYBACK)
                .setContentTitle("Onyx").setContentText("Streaming to external player").setOngoing(true)
                .setContentIntent(OnyxNotifications.open(this, "home")).addAction(0, "Stop", stop).build()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else startForeground(NOTIFICATION, notification)
            if (wakeLock == null) wakeLock = (getSystemService(POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GDStream::ArchivePlayback").apply {
                    setReferenceCounted(false)
                    @Suppress("WakelockTimeout")
                    acquire() // Released by service destruction / explicit Stop, including long BD50 playback.
                }
            @Suppress("DEPRECATION")
            if (wifiLock == null) wifiLock = (applicationContext.getSystemService(WIFI_SERVICE) as WifiManager)
                .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "GDStream::ArchiveWifi").apply { acquire() }
            handler.postDelayed(checkIdle, 1000)
            DebugLogger.log("ARCHIVE_BRIDGE_READY", "Foreground service and playback locks active")
        } catch (error: Exception) {
            DebugLogger.log("ARCHIVE_BRIDGE_ERR", isoFailureDetails(error))
            shutdown()
        }
        return START_NOT_STICKY
    }

    private fun shutdown() {
        handler.removeCallbacks(checkIdle)
        SecurityVaultModule.releaseExternal(owner)
        stopSelfResult(lastStart)
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        shutdown()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        SecurityVaultModule.releaseExternal(owner)
        handler.removeCallbacks(checkIdle)
        try { if (wifiLock?.isHeld == true) wifiLock?.release() } finally {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        }
        DebugLogger.log("ARCHIVE_BRIDGE_STOP", "Playback service released; listener remains available while app lives")
        super.onDestroy()
    }
    override fun onBind(intent: Intent?): IBinder? = null
}

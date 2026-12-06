package com.gdstream

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import java.io.File

class UpdateInstallReceiver : BroadcastReceiver() {
    @Suppress("DEPRECATION")
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == UpdateNotifications.DISMISS_OFFER) {
            NotificationManagerCompat.from(context).cancel(UpdateNotifications.OFFER)
            return
        }
        val prefs = UpdateRepo.prefs(context)
        val id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        if (id < 0 || id != prefs.getInt("installSession", -1)) return
        val stage = when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirmation = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                if (confirmation != null) {
                    pendingConfirmation = id to confirmation
                    prefs.edit().putString("installStage", "confirm").commit()
                    return
                }
                "installFailed"
            }
            PackageInstaller.STATUS_SUCCESS -> "complete"
            PackageInstaller.STATUS_FAILURE_ABORTED -> "manual"
            else -> "installFailed"
        }
        pendingConfirmation = null
        prefs.edit().remove("installSession").putString("installStage", stage).commit()
    }

    companion object {
        // The system supplies this intent to the private receiver. Present it only from
        // the resumed activity; a background download must not steal foreground focus.
        internal var pendingConfirmation: Pair<Int, Intent>? = null
            private set

        fun submit(ctx: Context, apk: File) {
            val installer = ctx.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(ctx.packageName)
                setSize(apk.length())
                if (Build.VERSION.SDK_INT >= 26) setInstallReason(PackageManager.INSTALL_REASON_USER)
                if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
            val id = installer.createSession(params)
            try {
                UpdateRepo.prefs(ctx).edit().putInt("installSession", id).putString("installStage", "staging").commit()
                installer.openSession(id).use { session ->
                    session.openWrite("base.apk", 0, apk.length()).use { out ->
                        apk.inputStream().use { it.copyTo(out, 128 * 1024) }
                        session.fsync(out)
                    }
                    val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                    val result = PendingIntent.getBroadcast(ctx, id, Intent(ctx, UpdateInstallReceiver::class.java), flags)
                    UpdateRepo.prefs(ctx).edit().putString("installStage", "committed").commit()
                    session.commit(result.intentSender)
                }
            } catch (e: Exception) {
                runCatching { installer.abandonSession(id) }
                throw e
            }
        }
    }
}

package com.gdstream

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.LiveData
import androidx.lifecycle.Observer
import androidx.work.*
import com.facebook.react.bridge.*
import com.facebook.react.common.LifecycleState
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executors

class AppUpdaterModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx), LifecycleEventListener {
    override fun getName() = "AppUpdater"
    private val io = Executors.newSingleThreadExecutor()
    private val prefs = UpdateRepo.prefs(ctx)
    private val manager get() = WorkManager.getInstance(ctx)
    @Volatile private var enabled = false
    @Volatile private var checked: UpdateRelease? = null
    private var observed: LiveData<WorkInfo?>? = null
    private var launching = false
    private var downloading: UUID? = null
    private val workObserver = Observer<WorkInfo?> { info -> if (enabled && info != null) deliver(info) }
    private val intents = object : BaseActivityEventListener() {
        override fun onNewIntent(intent: Intent) {
            if (enabled && UpdateNotifications.fromNotification(ctx, intent)) emit("UpdateNotification", Arguments.createMap())
        }
    }

    init { ctx.addLifecycleEventListener(this); ctx.addActivityEventListener(intents) }

    private fun emit(name: String, payload: WritableMap) {
        if (enabled && ctx.hasActiveReactInstance()) ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(name, payload)
    }
    private fun transfer() = UpdateRelease.restore(prefs.getString("transferRelease", null))
    private fun workId() = prefs.getString("workId", null)?.let(UUID::fromString)
    private fun installedName() = UpdateRepo.installed(ctx).versionName.orEmpty()
    private fun releaseMap(release: UpdateRelease?, current: String) = Arguments.createMap().apply {
        putBoolean("updateAvailable", release != null && UpdateVersions.compare(release.version, current) > 0)
        putString("currentVersion", current)
        putString("latestVersion", release?.version ?: current)
        putString("releaseNotes", release?.notes.orEmpty())
        putString("apkUrl", release?.url.orEmpty())
        putDouble("apkSizeBytes", release?.size?.toDouble() ?: 0.0)
    }

    @ReactMethod fun getInstalledVersion(promise: Promise) {
        val installed = UpdateRepo.installed(ctx)
        promise.resolve(Arguments.createMap().apply {
            putString("versionName", installed.versionName)
            putDouble("versionCode", UpdateRepo.code(installed).toDouble())
        })
    }

    @ReactMethod fun checkForUpdate(promise: Promise) {
        io.execute {
            try {
                val current = installedName()
                val release = UpdateRepo.latest()
                checked = release?.takeIf { UpdateVersions.compare(it.version, current) > 0 }
                promise.resolve(releaseMap(release, current))
            } catch (e: Exception) { promise.reject("UPDATE_CHECK", "Could not check GitHub Releases. Try again.", e) }
        }
    }

    @ReactMethod fun setUpdatesActive(active: Boolean) {
        UiThreadUtil.runOnUiThread {
            enabled = active
            if (active) {
                UpdateCheckWorker.schedule(ctx)
                observe()
                resumeInstall()
            } else { observed?.removeObserver(workObserver); observed = null }
        }
    }

    @ReactMethod fun consumeUpdateIntent(promise: Promise) {
        UiThreadUtil.runOnUiThread {
            val intent = ctx.currentActivity?.intent
            if (!enabled || intent == null || !UpdateNotifications.fromNotification(ctx, intent)) { promise.resolve(null); return@runOnUiThread }
            val start = intent.getBooleanExtra("autoStartDownload", false)
            intent.removeExtra("openUpdateModal")
            promise.resolve(Arguments.createMap().apply { putBoolean("autoStartDownload", start) })
        }
    }

    private fun observe() {
        observed?.removeObserver(workObserver)
        downloading = null
        observed = workId()?.let { manager.getWorkInfoByIdLiveData(it) }
        observed?.observeForever(workObserver)
    }

    private fun state(phase: String, release: UpdateRelease, error: String? = null) {
        emit("UpdateTransferState", Arguments.createMap().apply {
            putString("phase", phase)
            putMap("release", releaseMap(release, installedName()))
            if (error != null) putString("error", error)
        })
    }

    private fun deliver(info: WorkInfo) {
        if (info.id != workId()) return
        val release = transfer() ?: return
        if (UpdateVersions.compare(release.version, installedName()) <= 0) return
        if (prefs.getString("cancelId", null) == info.id.toString()) {
            state("cancelled", release)
            return
        }
        when (info.state) {
            WorkInfo.State.ENQUEUED, WorkInfo.State.RUNNING, WorkInfo.State.BLOCKED -> {
                if (downloading != info.id) { downloading = info.id; state("downloading", release) }
                emit("UpdateDownloadProgress", Arguments.createMap().apply {
                    putInt("percent", info.progress.getInt("percent", 0))
                    putDouble("downloadedBytes", info.progress.getLong("downloadedBytes", 0).toDouble())
                    putDouble("totalBytes", release.size.toDouble())
                })
            }
            WorkInfo.State.SUCCEEDED -> {
                if (UpdateRepo.apk(ctx).isFile) { state("ready", release); resumeInstall() }
                else state("idle", release)
            }
            WorkInfo.State.CANCELLED -> state("cancelled", release)
            WorkInfo.State.FAILED -> state("failed", release, info.outputData.getString("error") ?: "Download interrupted. Try again.")
        }
    }

    @ReactMethod fun downloadAndInstallUpdate(apkUrl: String, promise: Promise) {
        io.execute {
            try {
                val release = checked?.takeIf { it.url == apkUrl && enabled } ?: throw IOException("Check for updates again.")
                val previous = transfer()
                val id = workId()
                val existing = id?.let { manager.getWorkInfoById(it).get() }
                if (existing != null && !existing.state.isFinished) {
                    if (previous?.url != apkUrl) throw IOException("Cancel the current update download first.")
                    UiThreadUtil.runOnUiThread { observe() }
                } else if (previous?.digest == release.digest && previous.version == release.version && !prefs.contains("cancelId") && prefs.contains("installStage") && UpdateRepo.apk(ctx).isFile) {
                    UiThreadUtil.runOnUiThread { install(true, promise) }
                    return@execute
                } else {
                    val job = OneTimeWorkRequest.Builder(UpdateDownloadWorker::class.java)
                        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
                    prefs.edit().putString("workId", job.id.toString()).putString("transferRelease", release.json().toString())
                        .remove("installStage").remove("cancelId").commit()
                    manager.enqueueUniqueWork("apk-download", ExistingWorkPolicy.KEEP, job).result.get()
                    UiThreadUtil.runOnUiThread { if (enabled) observe() }
                }
                promise.resolve(true)
            } catch (e: Exception) { promise.reject("UPDATE_DOWNLOAD", e.message, e) }
        }
    }

    @ReactMethod fun cancelDownload(promise: Promise) {
        io.execute {
            try {
                workId()?.let {
                    prefs.edit().putString("cancelId", it.toString()).remove("installStage").commit()
                    manager.cancelWorkById(it).result.get()
                    NotificationManagerCompat.from(ctx).cancel(UpdateNotifications.OFFER)
                    val release = transfer()
                    UiThreadUtil.runOnUiThread { if (release != null) state("cancelled", release) }
                }
                promise.resolve(true)
            }
            catch (e: Exception) { promise.reject("UPDATE_CANCEL", e) }
        }
    }

    @ReactMethod fun installDownloadedApk(promise: Promise) { UiThreadUtil.runOnUiThread { install(true, promise) } }

    private fun resumeInstall() {
        if (prefs.getString("cancelId", null) != null) return
        if (!enabled || launching || ctx.lifecycleState != LifecycleState.RESUMED) return
        val release = transfer() ?: return
        if (UpdateVersions.compare(release.version, installedName()) <= 0 || !UpdateRepo.apk(ctx).isFile) return
        val stage = prefs.getString("installStage", null) ?: return
        state("ready", release)
        if (stage == "pending" || (stage == "settings" && allowed())) install(false, null)
    }

    private fun allowed() = Build.VERSION.SDK_INT < 26 || ctx.packageManager.canRequestPackageInstalls()

    private fun install(explicit: Boolean, promise: Promise?) {
        if (launching) { promise?.resolve(true); return }
        val release = transfer()
        val apk = UpdateRepo.apk(ctx)
        if (!enabled || release == null || !prefs.contains("installStage") || !apk.isFile) {
            promise?.reject("UPDATE_MISSING", "Download the update again."); return
        }
        if (ctx.currentActivity == null || ctx.lifecycleState != LifecycleState.RESUMED) { promise?.resolve(false); return }
        launching = true
        io.execute {
            try {
                UpdateRepo.verify(ctx, apk, release)
                UiThreadUtil.runOnUiThread {
                    try {
                        val activity = ctx.currentActivity
                        if (enabled && activity != null && ctx.lifecycleState == LifecycleState.RESUMED && transfer() == release && prefs.contains("installStage") && !prefs.contains("cancelId")) {
                            if (allowed()) {
                                val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".updateprovider", apk)
                                activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
                                prefs.edit().putString("installStage", "presented").apply()
                                NotificationManagerCompat.from(ctx).cancel(UpdateNotifications.OFFER)
                            } else if (explicit || prefs.getString("installStage", null) == "pending") {
                                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.packageName)))
                                prefs.edit().putString("installStage", "settings").apply()
                            }
                            state("ready", release)
                        }
                        promise?.resolve(true)
                    } catch (e: Exception) {
                        prefs.edit().putString("installStage", "manual").apply()
                        state("ready", release, "Could not open the installer. Check your installation settings.")
                        promise?.reject("UPDATE_INSTALL", e)
                    } finally { launching = false }
                }
            } catch (e: Exception) {
                // Android can reclaim cache files between download and the return from Settings.
                prefs.edit().remove("installStage").commit()
                UiThreadUtil.runOnUiThread { launching = false; state("failed", release, e.message); promise?.reject("UPDATE_VERIFY", e) }
            }
        }
    }

    override fun onHostResume() { resumeInstall() }
    override fun onHostPause() {}
    override fun onHostDestroy() {}
    override fun invalidate() {
        enabled = false
        ctx.removeLifecycleEventListener(this)
        ctx.removeActivityEventListener(intents)
        UiThreadUtil.runOnUiThread { observed?.removeObserver(workObserver); observed = null }
        io.shutdown()
        super.invalidate()
    }
}

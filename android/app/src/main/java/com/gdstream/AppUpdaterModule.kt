package com.gdstream

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import android.content.SharedPreferences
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
            if (!enabled) return
            val route = OnyxNotifications.pending.get() ?: return
            emit(if (route.isUpdate) "UpdateNotification" else "LibraryNotification", Arguments.createMap())
        }
    }

    private val installListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == "installStage" && enabled) UiThreadUtil.runOnUiThread { resumeInstall() }
    }
    init { prefs.registerOnSharedPreferenceChangeListener(installListener); ctx.addLifecycleEventListener(this); ctx.addActivityEventListener(intents) }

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
                checked?.let { if (enabled) runCatching { UpdateNotifications.offer(ctx, it) } }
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
            val route = OnyxNotifications.pending.get()
            if (!enabled || route == null || !route.isUpdate || !OnyxNotifications.pending.compareAndSet(route, null)) {
                promise.resolve(null)
                return@runOnUiThread
            }
            promise.resolve(Arguments.createMap().apply { putBoolean("autoStartDownload", route.kind == "install") })
        }
    }

    // Peek during profile selection without consuming a route or running download controls.
    @ReactMethod fun hasPendingTitleIntent(promise: Promise) {
        promise.resolve(OnyxNotifications.pending.get()?.kind in setOf("details", "play", "savedDetails", "savedPlay"))
    }

    @ReactMethod fun consumeLibraryIntent(promise: Promise) {
        val route = OnyxNotifications.pending.get()
        if (!WorkerAccess.authenticated || route == null || route.isUpdate || !OnyxNotifications.pending.compareAndSet(route, null)) {
            promise.resolve(null)
            return
        }
        if (route.kind == "resume" || route.kind == "cancel") {
            val engine = ctx.getNativeModule("DownloadEngine") as? DownloadEngineModule
            engine?.controlFromNotice(route, true) {}
        }
        promise.resolve(Arguments.createMap().apply {
            putString("kind", route.kind)
            putString("target", route.target)
        })
    }

    @ReactMethod fun claimCatalogTitles(ids: String, promise: Promise) {
        promise.resolve(runCatching { PushSync.catalog(ctx, ids) }.getOrDefault(ids))
    }

    @ReactMethod fun notifyTitles(key: String, title: String, subtitle: String, artwork: String) {
        if (enabled && key.matches(Regex("[0-9a-f]{16}"))) runCatching {
            OnyxNotifications.title(ctx, key, title, subtitle, artwork, false)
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
                    putDouble("speed", info.progress.getLong("speed", 0).toDouble())
                    putInt("percent", info.progress.getInt("percent", 0))
                    putDouble("downloadedBytes", info.progress.getLong("downloadedBytes", 0).toDouble())
                    putDouble("totalBytes", release.size.toDouble())
                })
            }
            WorkInfo.State.SUCCEEDED -> {
                if (UpdateRepo.apk(ctx).isFile) { resumeInstall() }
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
                        .remove("installStage").remove("installSession").remove("cancelId").commit()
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
        when (stage) {
            "pending" -> install(false, null)
            "settings" -> if (allowed()) install(false, null) else state("permission", release, "Allow updates from Onyx in Settings.")
            "manual", "presented" -> state("ready", release)
            "installFailed" -> state("installFailed", release, "Android could not install this update. Try again.")
            "confirm", "staging" -> {
                val id = prefs.getInt("installSession", -1)
                val prompt = UpdateInstallReceiver.pendingConfirmation?.takeIf { it.first == id }?.second
                if (stage == "confirm" && prompt != null) {
                    val activity = ctx.currentActivity ?: return
                    prefs.edit().putString("installStage", "committed").apply()
                    if (runCatching { activity.startActivity(prompt) }.isFailure)
                        prefs.edit().putString("installStage", "installFailed").apply()
                } else {
                    // The process was recreated while writing or waiting for confirmation.
                    prefs.edit().remove("installSession").putString("installStage", "pending").apply()
                    runCatching { ctx.packageManager.packageInstaller.abandonSession(id) }
                }
            }
            "committed" -> {
                val id = prefs.getInt("installSession", -1)
                val info = ctx.packageManager.packageInstaller.getSessionInfo(id)
                if (info == null || (Build.VERSION.SDK_INT >= 26 && !info.isSealed)) {
                    if (info != null) runCatching { ctx.packageManager.packageInstaller.abandonSession(id) }
                    prefs.edit().remove("installSession").putString("installStage", "installFailed").apply()
                } else state("installing", release)
            }
        }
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
        if (prefs.getString("installStage", null) == "committed") { promise?.resolve(true); return }
        launching = true
        state("installing", release)
        io.execute {
            try {
                UpdateRepo.verify(ctx, apk, release)
                if (transfer() != release || prefs.contains("cancelId") || !enabled) throw IOException("Update cancelled")
                if (allowed()) {
                    UpdateInstallReceiver.submit(ctx, apk)
                    UiThreadUtil.runOnUiThread {
                        launching = false
                        NotificationManagerCompat.from(ctx).cancel(UpdateNotifications.OFFER)
                        resumeInstall()
                        promise?.resolve(true)
                    }
                } else UiThreadUtil.runOnUiThread {
                    try {
                        if (explicit || prefs.getString("installStage", null) == "pending") {
                            val activity = checkNotNull(ctx.currentActivity)
                            prefs.edit().putString("installStage", "settings").apply()
                            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.packageName)))
                        }
                        promise?.resolve(true)
                    } catch (e: Exception) {
                        state("permission", release, "Open Settings to allow updates from Onyx.")
                        promise?.reject("UPDATE_PERMISSION", e)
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
        prefs.unregisterOnSharedPreferenceChangeListener(installListener)
        ctx.removeLifecycleEventListener(this)
        ctx.removeActivityEventListener(intents)
        UiThreadUtil.runOnUiThread { observed?.removeObserver(workObserver); observed = null }
        io.shutdown()
        super.invalidate()
    }
}

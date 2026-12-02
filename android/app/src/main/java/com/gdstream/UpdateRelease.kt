package com.gdstream

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

private const val RELEASES_REPOSITORY = "nandhu00090/onyx-releases"

internal object UpdateVersions {
    private val pattern = Regex("""v?(\d{1,9}\.\d{1,9}(?:\.\d{1,9})?)""")
    fun name(tag: String): String = pattern.matchEntire(tag)?.groupValues?.get(1)
        ?: throw IOException("Invalid release version")
    fun compare(left: String, right: String): Int {
        fun parts(value: String) = name(value).split('.').map(String::toInt)
        val a = parts(left)
        val b = parts(right)
        for (i in 0..2) {
            val difference = a.getOrElse(i) { 0 }.compareTo(b.getOrElse(i) { 0 })
            if (difference != 0) return difference
        }
        return 0
    }
}

internal data class UpdateRelease(val version: String, val notes: String, val url: String, val size: Long, val digest: String) {
    fun json() = JSONObject().put("version", version).put("notes", notes).put("url", url).put("size", size).put("digest", digest)

    companion object {
        private const val REPO = "https://github.com/$RELEASES_REPOSITORY/releases/download/"
        fun parse(json: JSONObject): UpdateRelease? {
            if (json.optBoolean("draft") || json.optBoolean("prerelease")) return null
            val tag = json.getString("tag_name")
            val version = UpdateVersions.name(tag)
            // Historical v1.0.<run> tags described CI runs, not the APK's versionName.
            if (json.optString("name") == "GDStream $tag (Latest Build)") return null
            val assets = json.getJSONArray("assets")
            val apks = (0 until assets.length()).map(assets::getJSONObject).filter {
                it.optString("name").endsWith(".apk", true) && it.optString("state") == "uploaded"
            }
            val asset = apks.firstOrNull { it.getString("name") == "GDStream.apk" } ?: apks.singleOrNull()
                ?: throw IOException("No universal Onyx APK in this release")
            val name = asset.getString("name")
            val url = asset.getString("browser_download_url")
            val digest = asset.optString("digest").removePrefix("sha256:")
            val size = asset.getLong("size")
            if (!name.matches(Regex("""[\w.-]+\.apk""", RegexOption.IGNORE_CASE)) || url != REPO + tag + "/" + name ||
                size <= 0 || !digest.matches(Regex("[0-9a-f]{64}"))) throw IOException("Invalid release asset")
            return UpdateRelease(version, json.optString("body").take(12000), url, size, digest)
        }
        fun restore(raw: String?) = raw?.let { runCatching {
            val j = JSONObject(it)
            // Pending downloads can survive installation of an app from a new release channel.
            if (!j.getString("url").startsWith(REPO)) return@runCatching null
            UpdateRelease(j.getString("version"), j.getString("notes"), j.getString("url"), j.getLong("size"), j.getString("digest"))
        }.getOrNull() }
    }
}

internal object UpdateRepo {
    val http = OkHttpClient.Builder().followSslRedirects(false).connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS).build()
    fun prefs(ctx: Context) = ctx.getSharedPreferences("gdstream_updates", Context.MODE_PRIVATE)
    fun apk(ctx: Context) = File(ctx.cacheDir, "updates/gdstream-update.apk")
    fun latestRequest(): Request = Request.Builder().url("https://api.github.com/repos/$RELEASES_REPOSITORY/releases/latest")
            .header("Accept", "application/vnd.github+json").header("User-Agent", "GDStream-Updater").build()

    fun latest(): UpdateRelease? {
        http.newCall(latestRequest()).execute().use { response ->
            if (response.code == 404) return null
            if (!response.isSuccessful) throw IOException("GitHub release check failed (HTTP " + response.code + ")")
            return UpdateRelease.parse(JSONObject(checkNotNull(response.body).string()))
        }
    }

    @Suppress("DEPRECATION")
    private fun flags() = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    @Suppress("DEPRECATION")
    fun installed(ctx: Context): PackageInfo = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
    @Suppress("DEPRECATION")
    fun code(info: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
    @Suppress("DEPRECATION")
    private fun signers(info: PackageInfo) =
        (if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures)
            .orEmpty().map { it.toCharsString() }.toSet()

    @Suppress("DEPRECATION")
    fun verify(ctx: Context, file: File, release: UpdateRelease) {
        if (file.length() != release.size) throw IOException("Incomplete update. Download it again.")
        val sha = MessageDigest.getInstance("SHA-256")
        file.inputStream().buffered().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                sha.update(buf, 0, n)
            }
        }
        if (sha.digest().joinToString("") { "%02x".format(it) } != release.digest) throw IOException("APK checksum does not match GitHub")
        val pm = ctx.packageManager
        val archive = pm.getPackageArchiveInfo(file.path, flags()) ?: throw IOException("Unreadable update package")
        val current = pm.getPackageInfo(ctx.packageName, flags())
        val expected = signers(current)
        if (archive.packageName != ctx.packageName || expected.isEmpty() || expected != signers(archive) ||
            archive.versionName != release.version || code(archive) <= code(current) ||
            UpdateVersions.compare(release.version, current.versionName.orEmpty()) <= 0)
            throw IOException("APK identity, signer or version does not match this update")
    }
}

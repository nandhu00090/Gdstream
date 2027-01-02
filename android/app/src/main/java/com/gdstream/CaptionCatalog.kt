package com.gdstream

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit

private const val BASE = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/"
private const val TREE = "https://huggingface.co/api/models/TelegramMessenger/TinyASR/tree/main/models"
private const val TTL = 12 * 60 * 60 * 1000L
internal const val VAD = "silero-vad"
internal const val MIB = 1024L * 1024

internal fun File.replaceText(text: String) {
    val temp = File("$path.part")
    try {
        temp.writeText(text)
        check(temp.renameTo(this))
    } finally {
        temp.delete()
    }
}

internal class CaptionDownload {
    @Volatile private var cancelled = false
    @Volatile private var call: Call? = null

    fun cancel() {
        cancelled = true
        call?.cancel()
    }

    fun checkActive() {
        if (cancelled) throw InterruptedIOException("Cancelled")
    }

    fun fetch(client: OkHttpClient, url: String, etag: String? = null): Response {
        val builder = Request.Builder().url(url).header("Accept-Encoding", "identity")
        if (!etag.isNullOrEmpty()) builder.header("If-None-Match", etag)
        val request = client.newCall(builder.build())
        call = request
        checkActive()
        val response = request.execute()
        if (!response.request.url.isHttps || !(response.isSuccessful || response.code == 304 && etag != null)) {
            response.close()
            error("Caption request failed")
        }
        return response
    }
}

internal fun captionBase(code: String) = if (code == VAD) code else code.substringBefore('-')

// Upstream ranks by minimum compatible engine version, then number of dialects.
// Helpers use their entire name. One URL may win several independent languages.
internal fun resolvePacks(json: String, version: Int, tree: JSONArray? = null): Map<String, CaptionPack> {
    val objects = mutableMapOf<String, JSONObject>()
    if (tree != null) for (i in 0 until tree.length()) {
        val entry = tree.getJSONObject(i)
        val lfs = entry.optJSONObject("lfs") ?: continue
        objects[BASE + entry.getString("path")] = lfs
    }
    val winners = linkedMapOf<String, Pair<List<String>, CaptionPack>>()
    val entries = JSONArray(json)
    val allowed = Regex("[A-Za-z0-9_.-]+[.](tzf|onnx)[.]gz")
    for (i in 0 until entries.length()) {
        val item = entries.getJSONObject(i)
        val minimum = item.getInt("version")
        if (minimum !in 1..version) continue
        val url = item.getString("model")
        val prefix = BASE + "models/"
        if (!url.startsWith(prefix) || !allowed.matches(url.removePrefix(prefix))) continue
        val lfs = objects[url]
        val sha = if (item.has("sha256")) item.getString("sha256") else lfs?.getString("oid")
        val size = when {
            item.has("size") -> item.getLong("size")
            item.has("size_bytes") -> item.getLong("size_bytes")
            else -> lfs?.getLong("size")
        }
        require(sha == null || sha.matches(Regex("[0-9a-fA-F]{64}")))
        require(size == null || size in 1..96 * MIB)
        val pack = CaptionPack(url, minimum, sha?.lowercase(), size)
        val languages = item.getJSONArray("languages")
        val codes = (0 until languages.length()).map { languages.getString(it).lowercase().replace('_', '-') }
            .distinct().filter { it.isNotBlank() && it != "tinylid" && it != "tinypar" &&
                (it == VAD) == url.endsWith(".onnx.gz") }
        for ((base, variants) in codes.groupBy(::captionBase)) {
            val previous = winners[base]
            if (previous == null || minimum > previous.second.version ||
                minimum == previous.second.version && variants.size > previous.first.size) {
                winners[base] = variants to pack
            }
        }
    }
    val result = linkedMapOf<String, CaptionPack>()
    for ((base, winner) in winners) {
        val (codes, pack) = winner
        for (code in codes) result[code] = pack
        // Keep the existing plain English selection. The engine accepts it for the first dialect.
        if (base == "en") result[base] = pack
    }
    require(VAD in result && result.size > 1)
    return result
}

internal class CaptionCatalog(
    dir: File, client: OkHttpClient, private val version: Int,
    private val fallback: () -> String, private val now: () -> Long
) {
    private val http = client.newBuilder().callTimeout(5, TimeUnit.SECONDS).build()
    private val file = File(dir, "catalog.json")
    private val legacy = File(dir, "models.json")
    private var retryAfter = 0L
    var offline = false
        private set

    // The raw array from pre-.7 installations also identifies the legacy disk files.
    fun legacyPacks(): Map<String, CaptionPack> = runCatching {
        resolvePacks(legacy.readText(), version)
    }.getOrDefault(emptyMap())

    private fun Response.jsonArray(): JSONArray {
        val data = requireNotNull(body).source()
        require(!data.request(512 * 1024L))
        return JSONArray(data.readUtf8())
    }

    fun list(force: Boolean, task: CaptionDownload): Map<String, CaptionPack> {
        val cache = runCatching { JSONObject(file.readText()) }.getOrNull()
        val saved = cache?.let { runCatching {
            resolvePacks(it.getJSONArray("entries").toString(), version, it.getJSONArray("tree"))
        }.getOrNull() }
        val time = now()
        if (!force && saved != null && time - cache.optLong("checked", -TTL) in 0 until TTL) {
            return saved
        }
        if (!force && time < retryAfter) return saved ?: legacyPacks().ifEmpty { resolvePacks(fallback(), version) }
        try {
            val tag = if (saved != null) cache.optString("etag").ifBlank { null } else null
            val fresh = JSONObject().put("checked", time)
            val entries = task.fetch(http, BASE + "models.json", tag).use { response ->
                if (response.code == 304) {
                    fresh.put("etag", tag)
                    requireNotNull(cache).getJSONArray("entries")
                } else {
                    fresh.put("etag", response.header("ETag"))
                    response.jsonArray()
                }
            }
            // models.json currently has only URL and engine version. A new LFS
            // object can replace a .gz at the same URL even on a manifest 304.
            val plain = resolvePacks(entries.toString(), version)
            val tree = if (plain.values.any { it.sha256 == null || it.size == null })
                task.fetch(http, TREE).use { it.jsonArray() } else JSONArray()
            val latest = resolvePacks(entries.toString(), version, tree)
            require(latest.values.all { it.sha256 != null && it.size != null })
            task.checkActive()
            file.replaceText(fresh.put("entries", entries).put("tree", tree).toString())
            offline = false
            retryAfter = 0
            return latest
        } catch (error: Exception) {
            task.checkActive()
            offline = true
            retryAfter = time + 5 * 60_000
            return saved ?: legacyPacks().ifEmpty { resolvePacks(fallback(), version) }
        }
    }
}

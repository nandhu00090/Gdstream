package com.gdstream

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FilterInputStream
import java.io.InputStream
import java.io.InterruptedIOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream

private const val BASE = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/"
private const val MIB = 1024L * 1024
internal const val VAD = "silero-vad"

private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }

internal data class CaptionPack(val url: String, val version: Int) {
    val id = url.substringAfterLast('/').substringBefore('.') + "@v$version"

    fun file(dir: File): File {
        val digest = MessageDigest.getInstance("SHA-256").digest(url.toByteArray())
        return File(dir, "$version-" + digest.hex())
    }

    // The upstream catalog has no digest field. Record SHA-256 of the actual
    // unpacked bytes, including when adopting an existing URL/version keyed file.
    fun record(target: File, checksum: String) {
        val temp = File(target.path + ".json.part")
        temp.writeText(JSONObject().put("url", url).put("version", version)
            .put("sha256", checksum).toString())
        check(temp.renameTo(File(target.path + ".json")))
    }

    fun verify(target: File, task: CaptionDownload): Boolean {
        if (target.length() == 0L) return false
        val digest = MessageDigest.getInstance("SHA-256")
        target.inputStream().use { input ->
            val bytes = ByteArray(65536)
            while (true) {
                task.checkActive()
                val n = input.read(bytes)
                if (n < 0) break
                digest.update(bytes, 0, n)
            }
        }
        val sha = digest.digest().hex()
        val metadata = File(target.path + ".json")
        if (!metadata.exists()) {
            record(target, sha)
            return true
        }
        return runCatching {
            val info = JSONObject(metadata.readText())
            info.getString("url") == url && info.getInt("version") == version && info.getString("sha256") == sha
        }.getOrDefault(false)
    }
}

private val sharedEnglish = CaptionPack(BASE + "models/en-ru-uk.tzf.gz", 10)

internal fun resolvePacks(json: String, version: Int): Map<String, CaptionPack> {
    val entries = JSONArray(json)
    val best = linkedMapOf<String, CaptionPack>()
    val allowed = Regex("[A-Za-z0-9_-]+[.](tzf|onnx)[.]gz")
    for (i in 0 until entries.length()) {
        val item = entries.getJSONObject(i)
        val minimum = item.getInt("version")
        if (minimum !in 1..version) continue
        val url = item.getString("model")
        val prefix = BASE + "models/"
        if (!url.startsWith(prefix) || !allowed.matches(url.removePrefix(prefix))) continue
        val languages = item.getJSONArray("languages")
        for (j in 0 until languages.length()) {
            val code = languages.getString(j).lowercase().replace('_', '-')
            if (code == "tinylid" || code == "tinypar" || code.isBlank()) continue
            if ((code == VAD) != url.endsWith(".onnx.gz")) continue
            if (minimum > (best[code]?.version ?: 0)) best[code] = CaptionPack(url, minimum)
        }
    }
    // v11 lists only regional codes on the English model. TinyASR accepts
    // "en" for its first dialect. Keep exact dialect matches and the shared ru/uk pack.
    val standalone = best["en-us"]
    if (standalone != null && standalone.version > (best["en"]?.version ?: 0)) best["en"] = standalone
    require(VAD in best && best.size > 1)
    return best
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

    fun fetch(client: OkHttpClient, url: String, consume: (InputStream, Long) -> Unit) {
        val request = client.newCall(Request.Builder().url(url).header("Accept-Encoding", "identity").build())
        call = request
        checkActive()
        request.execute().use { response ->
            check(response.isSuccessful && response.request.url.isHttps)
            val body = requireNotNull(response.body)
            consume(body.byteStream(), body.contentLength())
        }
    }
}

/** Disk operations run on a single IO executor. Only completed files are visible
 * to the recognition thread. A cached catalog is sufficient in airplane mode. */
internal class CaptionModels(private val dir: File) {
    private val client by lazy {
        OkHttpClient.Builder().followSslRedirects(false).readTimeout(30, TimeUnit.SECONDS).build()
    }
    private val manifest = File(dir, "models.json")
    @Volatile private var catalog = emptyMap<String, CaptionPack>()

    private val verified = mutableMapOf<CaptionPack, Pair<Long, Long>>()

    private fun installed(pack: CaptionPack, task: CaptionDownload): Boolean {
        val file = pack.file(dir)
        if (!file.isFile) return false
        val stamp = file.length() to file.lastModified()
        if (verified[pack] == stamp) return true
        if (!pack.verify(file, task)) return false
        verified[pack] = stamp
        return true
    }

    fun ready(task: CaptionDownload): Set<CaptionPack> =
        catalog.values.toSet().filterTo(mutableSetOf()) { installed(it, task) }

    fun updating(pack: CaptionPack): Boolean =
        pack.url.endsWith("/en.tzf.gz") && sharedEnglish.file(dir).isFile

    fun list(refresh: Boolean, task: CaptionDownload): Map<String, CaptionPack> {
        dir.mkdirs()
        val version = TinyAsr.version()
        val cached = runCatching { resolvePacks(manifest.readText(), version) }.getOrNull()
        val outdated = version >= 11 && cached?.get("en") == sharedEnglish
        if (!refresh && cached != null && !outdated) {
            catalog = cached
            return cached
        }
        try {
            task.fetch(client, BASE + "models.json") { stream, _ ->
                val json = stream.bufferedReader().use { it.readText() }
                val available = resolvePacks(json, version)
                check(version < 11 || available["en"] != sharedEnglish)
                val temp = File(dir, "models.tmp")
                temp.writeText(json)
                task.checkActive()
                check(temp.renameTo(manifest))
                catalog = available
            }
        } catch (error: Exception) {
            // Existing downloads still work offline. Retry the migration next time.
            task.checkActive()
            if (refresh || cached == null) throw error
            catalog = cached
        }
        return catalog
    }

    fun selection(language: String): CaptionSelection {
        val snapshot = catalog
        val pack = snapshot.getValue(language)
        return CaptionSelection(pack.id, pack.file(dir), snapshot.getValue(VAD).file(dir))
    }

    fun install(language: String, task: CaptionDownload, progress: (Long, Long) -> Unit) {
        val needed = listOf(language, VAD).map { catalog.getValue(it) }.filterNot { installed(it, task) }
        var done = 0L
        for ((index, pack) in needed.withIndex()) {
            val target = pack.file(dir)
            val temp = File(dir, "download.part")
            try {
                task.fetch(client, pack.url) { input, length ->
                    val later = if (index + 1 < needed.size) 2 * MIB else 0L
                    var received = 0L
                    var reportAt = 0L
                    val counted = object : FilterInputStream(input) {
                        override fun read(b: ByteArray, off: Int, len: Int): Int {
                            task.checkActive()
                            val n = super.read(b, off, len)
                            if (n > 0) received += n
                            if (received >= reportAt) {
                                progress(done + received, if (length > 0) done + length + later else -1L)
                                reportAt = received + 256 * 1024
                            }
                            return n
                        }
                    }
                    val checksum = unpack(counted, temp, task)
                    task.checkActive()
                    pack.record(target, checksum)
                    check(temp.renameTo(target))
                    verified[pack] = target.length() to target.lastModified()
                    done += received
                }
            } finally {
                temp.delete()
            }
        }
    }

    fun clear() {
        verified.clear()
        dir.listFiles()?.filter { it != manifest }?.forEach { check(it.delete()) }
    }
}

internal data class CaptionSelection(val id: String, val model: File, val vad: File)

internal fun unpack(input: InputStream, temp: File, task: CaptionDownload): String {
    val digest = MessageDigest.getInstance("SHA-256")
    GZIPInputStream(input, 65536).use { gzip ->
        temp.outputStream().use { output ->
            val buffer = ByteArray(65536)
            var total = 0L
            while (true) {
                task.checkActive()
                val n = gzip.read(buffer)
                if (n < 0) break
                total += n
                require(total <= 96 * MIB)
                digest.update(buffer, 0, n)
                output.write(buffer, 0, n)
            }
            require(total > 0)
        }
    }
    return digest.digest().hex()
}

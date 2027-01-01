package com.gdstream

import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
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

internal data class CaptionPack(val url: String, val version: Int) {
    fun file(dir: File): File {
        val digest = MessageDigest.getInstance("SHA-256").digest(url.toByteArray())
        return File(dir, "$version-" + digest.joinToString("") { "%02x".format(it) })
    }
}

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

    fun list(refresh: Boolean, task: CaptionDownload): Map<String, CaptionPack> {
        dir.mkdirs()
        val version = TinyAsr.version()
        val cached = runCatching { resolvePacks(manifest.readText(), version) }.getOrNull()
        if (!refresh && cached != null) {
            catalog = cached
            return cached
        }
        task.fetch(client, BASE + "models.json") { stream, _ ->
            val json = stream.bufferedReader().use { it.readText() }
            val available = resolvePacks(json, version)
            val temp = File(dir, "models.tmp")
            temp.writeText(json)
            check(temp.renameTo(manifest))
            catalog = available
        }
        return catalog
    }

    fun files(language: String): List<File> {
        val snapshot = catalog
        return listOf(language, VAD).map { snapshot.getValue(it).file(dir) }
    }

    fun install(language: String, task: CaptionDownload, progress: (Long, Long) -> Unit) {
        val needed = listOf(language, VAD).map { catalog.getValue(it) }.filterNot { it.file(dir).isFile }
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
                    unpack(counted, temp, task)
                    task.checkActive()
                    check(temp.renameTo(target))
                    done += received
                }
            } finally {
                temp.delete()
            }
        }
    }

    fun clear() {
        dir.listFiles()?.filter { it != manifest }?.forEach { check(it.delete()) }
    }
}

internal fun unpack(input: InputStream, temp: File, task: CaptionDownload) {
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
                output.write(buffer, 0, n)
            }
            require(total > 0)
        }
    }
}

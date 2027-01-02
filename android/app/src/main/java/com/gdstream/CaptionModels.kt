package com.gdstream

import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FilterInputStream
import java.io.InputStream
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream

private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }

// sha256 and size describe the compressed remote object. The sidecar below
// records the digest of the uncompressed bytes consumed by TinyASR.
internal data class CaptionPack(
    val url: String, val version: Int, val sha256: String? = null, val size: Long? = null
) {
    val id = url.substringAfterLast('/').substringBefore(".tzf") + "@v$version"

    fun file(dir: File): File {
        val digest = MessageDigest.getInstance("SHA-256").digest(url.toByteArray())
        return File(dir, "$version-" + digest.hex() + (sha256?.let { "-$it" } ?: ""))
    }

    fun record(target: File, checksum: String) {
        File(target.path + ".json").replaceText(JSONObject().put("url", url).put("version", version)
            .put("sha256", checksum).put("downloadSha256", sha256).put("downloadSize", size).toString())
    }

    fun verify(target: File, task: CaptionDownload): Boolean {
        val metadata = File(target.path + ".json")
        if (!metadata.isFile || target.length() == 0L) return false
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
        return runCatching {
            val info = JSONObject(metadata.readText())
            info.getString("url") == url && info.getInt("version") == version && info.getString("sha256") == sha &&
                (sha256 == null || info.getString("downloadSha256") == sha256 && info.getLong("downloadSize") == size)
        }.getOrDefault(false)
    }
}

internal data class CaptionSelection(val id: String, val model: File, val vad: File, val code: String)

private fun checkLoadable(selection: CaptionSelection) {
    val handle = TinyAsr.load(selection.model.path, selection.vad.path)
    check(handle != 0L)
    try {
        val session = TinyAsr.start(handle, selection.code, null, byteArrayOf(), byteArrayOf())
        check(session != 0L)
        TinyAsr.stop(session)
    } finally {
        TinyAsr.free(handle)
    }
}

/** Only the IO executor changes the catalog or installed index. A playback
 * reset reads one immutable snapshot, even during a two-file upgrade. */
internal class CaptionModels(
    private val dir: File,
    private val fallback: () -> String,
    private val version: () -> Int = { TinyAsr.version() },
    private val now: () -> Long = { System.currentTimeMillis() },
    private val validate: (CaptionSelection) -> Unit = ::checkLoadable,
    private val client: OkHttpClient = OkHttpClient.Builder()
        .followSslRedirects(false).connectTimeout(5, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build()
) {
    private val catalog by lazy { CaptionCatalog(dir, client, version(), fallback, now) }
    private val index = File(dir, "installed.json")
    private var desired = emptyMap<String, CaptionPack>()
    @Volatile private var installed = emptyMap<String, CaptionPack>()
    private var initialized = false
    private data class Stamp(val bytes: Long, val modified: Long, val metadata: Long)
    private fun stamp(file: File) = Stamp(file.length(), file.lastModified(), File(file.path + ".json").lastModified())
    private val verified = mutableMapOf<CaptionPack, Stamp>()

    private fun valid(pack: CaptionPack, task: CaptionDownload): Boolean {
        val file = pack.file(dir)
        if (!file.isFile) return false
        val stamp = stamp(file)
        if (verified[pack] == stamp) return true
        if (!pack.verify(file, task)) return false
        verified[pack] = stamp
        return true
    }

    private fun publish(packs: Map<String, CaptionPack>) {
        val entries = JSONArray()
        for ((pack, codes) in packs.keys.groupBy { packs.getValue(it) }) {
            entries.put(JSONObject().put("languages", JSONArray(codes)).put("model", pack.url)
                .put("version", pack.version).put("sha256", pack.sha256).put("size", pack.size))
        }
        index.replaceText(entries.toString())
        installed = packs
    }

    fun loadInstalled(task: CaptionDownload) {
        dir.mkdirs()
        if (!initialized) {
            val local = runCatching { resolvePacks(index.readText(), version()) }.getOrNull()
                ?: catalog.legacyPacks()
            installed = local.filterValues { valid(it, task) }
            if (installed.size == local.size) prune()
            initialized = true
        } else {
            installed = installed.filterValues { valid(it, task) }
        }
    }

    fun list(refresh: Boolean, task: CaptionDownload): Map<String, CaptionPack> {
        loadInstalled(task)
        desired = catalog.list(refresh, task)
        return installed + desired
    }

    // A new pack can replace a generic language with dialects or vice versa.
    // Use the actual code from the snapshot being opened, including on rollback.
    private fun localCode(language: String, snapshot: Map<String, CaptionPack>): String {
        if (language in snapshot) return language
        val base = captionBase(language)
        return snapshot.keys.firstOrNull { captionBase(it) == base } ?: language
    }

    fun ready(language: String): Boolean =
        VAD in installed && localCode(language, installed) in installed

    fun updating(language: String): Boolean {
        if (catalog.offline || !ready(language)) return false
        val next = desired[localCode(language, desired)] ?: return false
        return next != installed[localCode(language, installed)] || desired[VAD] != installed[VAD]
    }

    private fun selection(language: String, snapshot: Map<String, CaptionPack>): CaptionSelection {
        val code = localCode(language, snapshot)
        val pack = snapshot.getValue(code)
        return CaptionSelection(pack.id, pack.file(dir), snapshot.getValue(VAD).file(dir), code)
    }

    fun selection(language: String): CaptionSelection = selection(language, installed)

    fun install(language: String, task: CaptionDownload, progress: (Long, Long) -> Unit) {
        if (ready(language) && !updating(language)) return
        try {
            val model = desired.getValue(localCode(language, desired))
            val vad = desired.getValue(VAD)
            val needed = listOf(model, vad).filterNot { valid(it, task) }
            val total = needed.sumOf { requireNotNull(it.size) }
            var done = 0L
            for (pack in needed) {
                download(pack, task) { received -> progress(done + received, total) }
                done += requireNotNull(pack.size)
            }
            val changed = desired.filterValues { it == model || it == vad }
            val bases = changed.keys.mapTo(mutableSetOf(), ::captionBase)
            val next = installed.filterKeys { captionBase(it) !in bases } + changed
            task.checkActive()
            validate(selection(language, next))
            task.checkActive()
            publish(next)
        } catch (error: Exception) {
            task.checkActive()
            // First installs need a retry. Upgrades can use the intact old pair.
            if (!ready(language)) throw error
        }
    }

    private fun download(pack: CaptionPack, task: CaptionDownload, progress: (Long) -> Unit) {
        val target = pack.file(dir)
        val temp = File(dir, "download.part")
        val size = requireNotNull(pack.size)
        val digest = MessageDigest.getInstance("SHA-256")
        try {
            task.fetch(client, pack.url).use { response ->
                val body = requireNotNull(response.body)
                check(body.contentLength() < 0 || body.contentLength() == size)
                var received = 0L
                var reportAt = 0L
                val counted = object : FilterInputStream(DigestInputStream(body.byteStream(), digest)) {
                    override fun read(b: ByteArray, off: Int, len: Int): Int {
                        task.checkActive()
                        val n = super.read(b, off, len)
                        if (n > 0) received += n
                        check(received <= size)
                        if (received >= reportAt) {
                            progress(received)
                            reportAt = received + 256 * 1024
                        }
                        return n
                    }
                    override fun read(): Int {
                        val byte = ByteArray(1)
                        return if (read(byte, 0, 1) < 0) -1 else byte[0].toInt() and 255
                    }
                }
                val checksum = unpack(counted, temp, task)
                check(received == size && digest.digest().hex() == pack.sha256)
                task.checkActive()
                pack.record(target, checksum)
                check(temp.renameTo(target))
                verified[pack] = stamp(target)
            }
        } finally {
            temp.delete()
        }
    }

    // Only on the IO executor, after any worker opening an old generation
    // has exited. Keep shared packs while even one installed language uses them.
    fun prune() {
        val keep = installed.values.toSet()
        if (keep.isEmpty()) return
        val names = keep.map { it.file(dir).name }.toSet()
        val format = Regex("[0-9]+-[0-9a-f]{64}(-[0-9a-f]{64})?([.]json)?")
        dir.listFiles()?.filter { format.matches(it.name) && it.name.removeSuffix(".json") !in names }
            ?.forEach { it.delete() }
        verified.keys.retainAll(keep)
    }

    fun clear() {
        installed = emptyMap()
        verified.clear()
        dir.listFiles()?.filter { it.name !in setOf("models.json", "catalog.json") }?.forEach { check(it.delete()) }
    }
}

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

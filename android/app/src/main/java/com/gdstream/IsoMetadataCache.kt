package com.gdstream

import java.io.File
import java.io.IOException
import java.security.MessageDigest

internal fun canonicalIsoSourceUrl(url: String): String {
    val source = url.substringBefore('#')
    return runCatching { java.net.URI(source).normalize().toASCIIString() }.getOrDefault(source)
}

/** Split a logical metadata read at 2 MiB physical block boundaries. */
internal class IsoMetadataReadAhead(
    private val size: Long,
    private val cache: IsoChunkCache,
    private val session: IsoReadSession,
    private val executor: java.util.concurrent.ExecutorService,
    private val fetch: (Long, Long, IsoReadSession) -> ByteArray
) {
    fun read(first: Long, last: Long, parallel: Boolean = true): ByteArray {
        if (first < 0 || last >= size || last < first || last - first >= 8L * 1024 * 1024)
            throw IOException("Invalid ISO metadata range")
        val block = IsoChunkCache.METADATA_BLOCK_BYTES
        fun slice(start: Long, end: Long) = cache.read(start, end, 0, size - 1, session, block, fetch = fetch)
        if (!parallel || first / block == last / block) return slice(first, last)
        val jobs = (first / block..last / block).map { index ->
            executor.submit<ByteArray> { slice(maxOf(first, index * block), minOf(last, (index + 1) * block - 1)) }
        }
        val result = ByteArray((last - first + 1).toInt())
        var offset = 0
        try {
            for (job in jobs) {
                val bytes = job.get()
                bytes.copyInto(result, offset)
                offset += bytes.size
            }
        } finally { jobs.forEach { it.cancel(true) } }
        return result
    }
}

/** Resolved entry/profile blob, separate from transient proxy URLs and legacy ZIP identity rules. */
internal class IsoIndexDiskCache(private val directory: File, private val legacy: File? = null) {
    @Synchronized
    fun lastKnownSize(url: String): Long? {
        val prefix = identity(url) + "-"
        return directory.listFiles()?.filter { it.name.startsWith(prefix) && it.extension == "json" }
            ?.maxByOrNull { it.lastModified() }?.nameWithoutExtension?.substringAfterLast('-')?.toLongOrNull()
    }

    @Synchronized
    fun get(url: String, size: Long, variant: String = ""): String? {
        if (size <= 0) return null
        return try {
            val file = File(directory, key(url, size, variant))
            if (file.length() in 1..MAX_ENTRY_BYTES) file.readText(Charsets.UTF_8) else {
                if (variant.isNotEmpty()) return null
                val previous = File(legacy ?: return null, digest("8\n${url.substringBefore('#')}\n$size") + ".json")
                if (previous.length() !in 1..MAX_ENTRY_BYTES) return null
                val root = org.json.JSONObject(previous.readText(Charsets.UTF_8))
                if (root.optInt("isoIndexVersion") != 8) return null
                root.put("isoIndexVersion", VERSION).put("sourceSize", size).toString().also { put(url, size, it) }
            }
        } catch (_: IOException) { null } catch (_: org.json.JSONException) { null }
    }

    @Synchronized
    fun rememberInfo(url: String, size: Long, fileName: String, info: org.json.JSONObject, variant: String = "") {
        val root = get(url, size, variant)?.let { org.json.JSONObject(it) } ?: return
        val items = org.json.JSONArray(root.getString("rawJson"))
        for (i in 0 until items.length()) {
            val item = items.getJSONObject(i)
            if (item.optString("name") == fileName) {
                item.put("mediaInfo", info)
                put(url, size, root.put("rawJson", items.toString()).toString(), variant)
                return
            }
        }
    }

    @Synchronized
    fun put(url: String, size: Long, blob: String, variant: String = "") {
        if (size <= 0 || blob.toByteArray(Charsets.UTF_8).size > MAX_ENTRY_BYTES) return
        var temporary: File? = null
        try {
            directory.mkdirs()
            temporary = File.createTempFile("index-", ".tmp", directory)
            temporary.writeText(blob, Charsets.UTF_8)
            if (!temporary.renameTo(File(directory, key(url, size, variant)))) return
            directory.listFiles()?.filter { it.name.endsWith(".json") }
                ?.sortedByDescending { it.lastModified() }?.drop(64)?.forEach { it.delete() }
        } catch (_: IOException) {
        } finally { temporary?.delete() }
    }

    companion object {
        const val VERSION = 10
        private const val MAX_ENTRY_BYTES = 8L * 1024 * 1024
        fun key(url: String, size: Long, variant: String = ""): String {
            val id = identity(url)
            return if (variant.isEmpty()) "$id-$size.json" else "$id-${digest(variant)}-$size.json"
        }
        private fun identity(url: String) = digest("$VERSION\n${canonicalIsoSourceUrl(url)}")
        private fun digest(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(it.toInt() and 255) }
    }
}

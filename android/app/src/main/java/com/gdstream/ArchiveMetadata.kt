package com.gdstream

import java.io.File
import java.io.IOException

/** Access-ordered idle handles. Active playback, transfers and readers are
 * ineligible for eviction. Only the newly issued handle can exceed its budget. */
internal class RegistrationCache<T : Any>(
    private val capacity: Int,
    private val budget: Long,
    private val weight: (T) -> Long,
    private val pinned: (T) -> Boolean,
    private val evicted: (String) -> Unit = {}
) {
    private val rows = LinkedHashMap<String, T>(16, 0.75f, true)
    private var bytes = 0L
    val values get() = synchronized(this) { rows.values.toList() }
    @Synchronized operator fun get(id: String) = rows[id]
    @Synchronized fun getValue(id: String) = rows.getValue(id)
    @Synchronized fun clear() { rows.clear(); bytes = 0 }
    @Synchronized fun remove(id: String) {
        rows.remove(id)?.let { bytes -= weight(it); evicted(id) }
    }
    @Synchronized fun replace(id: String, old: T, fresh: T) {
        if (rows[id] === old) set(id, fresh)
    }
    @Synchronized fun computeIfAbsent(id: String, create: () -> T): T =
        rows[id] ?: create().also { set(id, it) }

    @Synchronized operator fun set(id: String, item: T) {
        val old = rows.put(id, item)
        bytes += weight(item) - (old?.let(weight) ?: 0L)
        if (rows.size <= capacity && bytes <= budget) return
        val iterator = rows.entries.iterator()
        while (iterator.hasNext() && (rows.size > capacity || bytes > budget)) {
            val (key, value) = iterator.next()
            if (key == id || pinned(value)) continue
            iterator.remove()
            bytes -= weight(value)
            evicted(key)
        }
    }
}

/** Disposable, independently replaceable records. No whole-library read or rewrite. */
internal class ZipIndexCache(private val directory: File, private val capacity: Int = 64,
    private val budget: Long = 16L * 1024 * 1024, private val recordLimit: Int = 2 * 1024 * 1024) {
    private fun file(key: String): File {
        require(key.matches(Regex("member-v3-[a-zA-Z0-9_-]+")))
        return File(directory, "$key.json")
    }

    @Synchronized operator fun get(key: String): String? {
        val record = file(key)
        if (record.length() !in 1L..recordLimit.toLong()) return null
        return try { record.readText().also { record.setLastModified(System.currentTimeMillis()) } }
        catch (_: IOException) { null }
    }

    @Synchronized operator fun set(key: String, blob: String) {
        if (blob.isEmpty() || blob.length > recordLimit) return
        val data = blob.toByteArray()
        if (data.size > recordLimit || data.size > budget) return
        val target = file(key)
        val temp = File(directory, "pending.tmp")
        try {
            directory.mkdirs()
            temp.writeBytes(data)
            if (!temp.renameTo(target)) return
            var bytes = data.size.toLong()
            directory.listFiles()?.filter { it != target && it.extension == "json" }
                ?.sortedByDescending { it.lastModified() }?.forEachIndexed { i, old ->
                    bytes += old.length()
                    if (i + 1 >= capacity || bytes > budget) old.delete()
                }
        } catch (_: IOException) {
            // The original archive is still available to the scanner.
        } finally { temp.delete() }
    }
}

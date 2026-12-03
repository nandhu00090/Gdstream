package com.gdstream

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaCodec
import android.media.MediaDataSource
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.net.Uri
import android.os.Build
import android.os.Process
import android.os.SystemClock
import android.util.Base64
import android.util.LruCache
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.concurrent.Executors

/** One decoder and one replaceable pending target, independent of the playback player and socket. */
internal class SeekThumbnails(private val context: Context) : AutoCloseable {
    private data class Job(val key: String, val url: String, val sec: Long, val promise: Promise,
                           val session: IsoReadSession = IsoReadSession())
    private val executor = Executors.newSingleThreadExecutor { task ->
        Thread({ Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND); task.run() }, "SeekThumbnail")
    }
    private val directory = File(context.cacheDir, "seek-previews")
    // Framework extractors re-read container headers and cue tables on each independent seek.
    private data class ContainerIndex(val base: Long, val size: Long,
        val headerPages: MutableMap<Long, ByteArray> = HashMap(), val tailPages: LruCache<Long, ByteArray> = LruCache(6))
    // Accessed only on the thumbnail executor. Pin the first MiB separately from seek/tail pages.
    private val indexes = LruCache<Pair<String, String>, ContainerIndex>(3)
    init {
        executor.execute { directory.listFiles()?.filter { it.extension != "jpg" }?.forEach { it.delete() } }
    }

    private var pending: Job? = null
    private var active: Job? = null
    private var draining = false

    private fun prefix(key: String) = MessageDigest.getInstance("SHA-256").digest(key.toByteArray())
        .joinToString("") { "%02x".format(it) } + "_"

    fun index(key: String, promise: Promise) {
        executor.execute {
            val items = Arguments.createArray()
            val prefix = prefix(key)
            directory.listFiles()?.filter { it.name.startsWith(prefix) && it.extension == "jpg" }?.forEach { file ->
                file.nameWithoutExtension.removePrefix(prefix).toIntOrNull()?.let { seconds ->
                    items.pushMap(Arguments.createMap().apply {
                        putInt("sec", seconds); putString("uri", Uri.fromFile(file).toString())
                    })
                }
            }
            promise.resolve(items)
        }
    }

    private val bufferingPlayers = mutableSetOf<Any>()

    @Synchronized fun buffering(owner: Any, buffering: Boolean) {
        if (buffering) {
            bufferingPlayers.add(owner)
            cancel()
        } else bufferingPlayers.remove(owner)
    }

    @Synchronized fun request(key: String, url: String, seconds: Long, promise: Promise) {
        cancel()
        if (bufferingPlayers.isNotEmpty()) { promise.resolve(null); return }
        pending = Job(key, url, seconds.coerceAtLeast(0), promise)
        if (!draining) {
            draining = true
            executor.execute(::drain)
        }
    }

    @Synchronized fun cancel() {
        pending?.promise?.resolve(null)
        pending = null
        active?.session?.cancel("thumbnail superseded")
    }

    private fun drain() {
        while (true) {
            val job = synchronized(this) {
                val next = pending
                if (next == null) { draining = false; return }
                active = next
                pending = null
                next
            }
            val result = try {
                render(job)?.let { file ->
                    job.session.checkActive()
                    Arguments.createMap().apply {
                        putString("uri", Uri.fromFile(file).toString())
                        putString("image", "data:image/jpeg;base64," + Base64.encodeToString(file.readBytes(), Base64.NO_WRAP))
                    }
                }
            } catch (_: Exception) { null } catch (_: LinkageError) { null }
            synchronized(this) {
                active = null
                job.promise.resolve(if (job.session.isCancelled) null else result)
            }
        }
    }

    private fun render(job: Job): File? {
        directory.mkdirs()
        val file = File(directory, prefix(job.key) + job.sec + ".jpg")
        if (file.isFile) {
            file.setLastModified(System.currentTimeMillis())
            return file
        }
        val id = ArchiveProxyStreams.streamId(job.url)
        val entry = if (id != null) SecurityVaultModule.previewEntry?.invoke(id) ?: return null else null
        // Unknown local proxy routes (including trailer HLS) must not become range probes.
        val origin = entry?.archiveUrl ?: job.url
        if (Uri.parse(origin).host in setOf("localhost", "127.0.0.1", "::1")) return null
        if (entry != null && entry.compressionMethod != 0 && entry.segments == null) return null
        val tmp = File.createTempFile("frame-", ".part", directory)
        try {
            PreviewBytes(context, origin, entry, job.session).use { bytes ->
                if (entry?.segments != null) {
                    if (!discFrame(entry, bytes, job, tmp)) return null
                } else {
                    val identity = job.key to origin
                    val index = indexes.get(identity) ?: run {
                        val base = when {
                            entry == null -> 0L
                            entry.dataStartOffset >= 0 -> entry.dataStartOffset
                            entry.archiveFormat == "ZIP" -> {
                                val header = bytes.read(entry.localHeaderOffset, 30)
                                if (!header.copyOfRange(0, 4).contentEquals(byteArrayOf(80, 75, 3, 4))) return null
                                fun u16(at: Int) = (header[at].toInt() and 255) + ((header[at + 1].toInt() and 255) shl 8)
                                entry.localHeaderOffset + 30 + u16(26) + u16(28)
                            }
                            else -> return null
                        }
                        ContainerIndex(base, entry?.uncompressedSize ?: bytes.length()).also { indexes.put(identity, it) }
                    }
                    val source = PreviewDataSource(bytes, index.base, index.size, index.headerPages, index.tailPages)
                    if (!fileFrame(source, job, tmp)) return null
                }
            }
            job.session.checkActive()
            if (tmp.length() == 0L || !tmp.renameTo(file)) return null
            // JPEG output is only 240x135. Both disk bytes and the number of entries are bounded.
            var used = 0L
            directory.listFiles()?.filter { it.extension == "jpg" }?.sortedByDescending { it.lastModified() }
                ?.forEachIndexed { index, item ->
                    used += item.length()
                    if (index >= 240 || used > 8L * 1024 * 1024) item.delete()
                }
            return file
        } finally { tmp.delete() }
    }

    private fun discFrame(entry: SecurityVaultModule.ArchiveEntryTarget, bytes: PreviewBytes, job: Job, out: File): Boolean {
        val virtual = IsoVirtualFile(checkNotNull(entry.segments), entry.isBdavM2ts)
        val timeUs = job.sec * 1_000_000
        val profile = entry.bluRay
        val start = if (entry.isBdavM2ts && profile != null) {
            val i = profile.points.binarySearchBy(timeUs) { it.timeUs }
            profile.points.getOrNull(if (i >= 0) i else (-i - 2).coerceAtLeast(0))?.position
                ?: profile.pcrIndex?.estimate(timeUs)?.position ?: return false
        } else {
            val i = entry.dvdStartsUs.binarySearch(timeUs)
            entry.dvdPlaylist.getOrNull(if (i >= 0) i else -i - 2)?.start ?: return false
        }
        val sample = File.createTempFile("sync-", if (entry.isBdavM2ts) ".ts" else ".vob", directory)
        try {
            val fetch = { a: Long, b: Long -> bytes.read(a, (b - a + 1).toInt()) }
            sample.outputStream().buffered().use { stream ->
                if (entry.isBdavM2ts) {
                    val program = profile?.program ?: BluRayPsi.program(virtual.read(0, minOf(65536L, virtual.size).toInt(), fetch) { _, _ -> })
                    program?.prefix(profile?.streams.orEmpty(), null, true)?.let(stream::write)
                }
                var pos = start
                val end = minOf(virtual.size, start + 4L * 1024 * 1024)
                while (pos < end) {
                    val count = minOf(188L * 4096, end - pos).toInt()
                    stream.write(virtual.read(pos, count, fetch) { _, _ -> })
                    pos += count
                }
            }
            return FfmpegBridge.previewFrame(sample, job.session, out)
        } finally { sample.delete() }
    }

    private fun fileFrame(source: MediaDataSource, job: Job, out: File): Boolean {
        val timeUs = job.sec * 1_000_000
        if (Build.VERSION.SDK_INT >= 27) {
            val retriever = MediaMetadataRetriever()
            val bitmap = try {
                retriever.setDataSource(source)
                retriever.getScaledFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 240, 135)
            } catch (_: RuntimeException) { null } finally { retriever.release() }
            if (bitmap != null) {
                try { return out.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 82, it) } }
                finally { bitmap.recycle() }
            }
        }
        // Older Fire OS and framework retrievers without a decoder: remux just the selected
        // compressed sync sample, then let the bundled software decoder scale its output.
        job.session.checkActive()
        val extractor = MediaExtractor()
        val sample = File.createTempFile("sync-", ".mp4", directory)
        try {
            extractor.setDataSource(source)
            val i = (0 until extractor.trackCount).firstOrNull {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
            } ?: return false
            extractor.selectTrack(i)
            extractor.seekTo(timeUs, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
            if (extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC == 0) return false
            val buffer = ByteBuffer.allocateDirect(4 * 1024 * 1024)
            val count = extractor.readSampleData(buffer, 0)
            if (count !in 1..buffer.capacity()) return false
            val mux = MediaMuxer(sample.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            try {
                val track = mux.addTrack(extractor.getTrackFormat(i))
                mux.start()
                mux.writeSampleData(track, buffer, MediaCodec.BufferInfo().apply { set(0, count, 0, MediaCodec.BUFFER_FLAG_KEY_FRAME) })
                mux.stop()
            } finally { mux.release() }
            return FfmpegBridge.previewFrame(sample, job.session, out)
        } finally { extractor.release(); sample.delete() }
    }

    override fun close() { cancel(); executor.shutdown() }
}

private class PreviewBytes(context: Context, val url: String, val entry: SecurityVaultModule.ArchiveEntryTarget?,
                           val owner: IsoReadSession) : AutoCloseable {
    private val uri = Uri.parse(url)
    private val asset = if (uri.scheme == "content") context.contentResolver.openAssetFileDescriptor(uri, "r") else null
    private val file = when (uri.scheme) {
        "content" -> FileInputStream(checkNotNull(asset).fileDescriptor)
        "file", null -> FileInputStream(checkNotNull(uri.path))
        else -> null
    }
    private var total = asset?.length?.takeIf { it > 0 } ?: file?.channel?.size() ?: -1
    private var remaining = 12 * 1024 * 1024
    private val deadline = SystemClock.elapsedRealtime() + 6000
    fun length(): Long { if (total < 0) read(0, 1); return total }

    fun read(start: Long, count: Int): ByteArray {
        owner.checkActive()
        if (SystemClock.elapsedRealtime() > deadline || count <= 0 || count > remaining) throw IOException("Preview read budget")
        remaining -= count
        if (file != null) {
            val buffer = ByteBuffer.allocate(count)
            while (buffer.hasRemaining()) {
                owner.checkActive()
                if (file.channel.read(buffer, (asset?.startOffset ?: 0) + start + buffer.position()) <= 0) throw IOException("Incomplete frame")
            }
            return buffer.array()
        }
        val end = start + count - 1
        if (entry?.archiveFormat == "ISO") {
            SecurityVaultModule.cachedPreviewRange(entry, start, end)?.let { return it }
        }
        val ranges = checkNotNull(SecurityVaultModule.previewRanges?.invoke(url))
        val conn = ranges.open(url, "bytes=$start-$end", 2500, 2500, owner)
        try {
            if (conn.responseCode != 206) throw IOException("Source does not support byte seeking")
            val header = conn.getHeaderField("Content-Range").orEmpty().trim()
            if (!header.startsWith("bytes $start-$end/", ignoreCase = true)) throw IOException("Incorrect preview range")
            total = header.substringAfter('/').toLong()
            if (total <= end) throw IOException("Invalid source length")
            return ByteArray(count).also { DataInputStream(conn.inputStream).readFully(it) }
        } finally { owner.disconnect(conn) }
    }

    override fun close() { try { file?.close() } finally { asset?.close() } }
}

/** MediaMetadataRetriever frequently asks for a few bytes. Coalesce nearby reads but keep offsets 64-bit. */
private class PreviewDataSource(val source: PreviewBytes, val base: Long, val length: Long,
                                val headerPages: MutableMap<Long, ByteArray>, val indexPages: LruCache<Long, ByteArray>) : MediaDataSource() {
    private var page = ByteArray(0)
    private var pageStart = -1L
    override fun getSize() = length
    @Synchronized override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        source.owner.checkActive()
        if (size == 0) return 0
        if (position < 0 || position >= length) return -1
        if (position < pageStart || position >= pageStart + page.size) {
            val pageBytes = 256L * 1024
            val start = position / pageBytes * pageBytes
            val header = start < 4 * pageBytes
            val remember = length - start <= 6 * pageBytes
            page = (if (header) headerPages[start] else if (remember) indexPages.get(start) else null)
                ?: source.read(base + start, minOf(pageBytes, length - start).toInt()).also {
                    if (header) headerPages[start] = it else if (remember) indexPages.put(start, it)
                }
            pageStart = start
        }
        val index = (position - pageStart).toInt()
        val n = minOf(size, page.size - index)
        page.copyInto(buffer, offset, index, index + n)
        return n
    }
    override fun close() {}
}

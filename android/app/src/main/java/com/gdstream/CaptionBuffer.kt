package com.gdstream

import android.os.Handler
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.SampleQueue
import java.util.concurrent.ArrayBlockingQueue

// Uses the advancing player clock, so buffering, pause and external-audio
// synchronization holds cannot expire a healthy stream.
internal class CaptionWatchdog {
    private var since: Long? = null
    private var previousPacket: Long? = null

    fun expired(position: Long, playing: Boolean, packet: Long?, busy: Boolean): Boolean {
        if (!playing || busy || packet != previousPacket || (packet != null && packet > position)) {
            previousPacket = packet
            since = null
            return false
        }
        val start = since ?: position.also { since = it }
        return position - start >= if (packet == null) 2000L else 3000L
    }
}

internal data class CaptionPacket(val format: Format, val ptsUs: Long, val bytes: ByteArray)

/**
 * Only the renderer knows which queue is playing (including alternate HLS renditions).
 * Inspect it on the consuming looper, where downstream discards and seeks also run.
 * The worker receives owned bytes, never an Allocation, SampleStream or player cursor.
 */
internal class CaptionBuffer(player: ExoPlayer, private val worker: CaptionWorker) : Runnable {
    private val handler = Handler(player.playbackLooper)
    private val renderers = (0 until player.rendererCount)
        .filter { player.getRendererType(it) == C.TRACK_TYPE_AUDIO }
        .map { player.getRenderer(it) }
    private var stream: Any? = null
    private var reader: CaptionQueueReader? = null
    @Volatile var positionUs = 0L
    @Volatile var periodUs = 0L
    @Volatile var atEnd = false

    @Volatile private var lastPacketMs: Long? = null
    private val watchdog = CaptionWatchdog()
    private var pcmSince = 0L
    private var pcmSequence = -1L

    // Called from the player's application looper. If neither source works,
    // terminate this selection instead of leaving a blank overlay indefinitely.
    fun healthy(position: Long, playing: Boolean): Boolean {
        worker.playbackMs = position
        if (worker.fallback) {
            val sequence = worker.pcm.offered
            if (!playing || sequence != pcmSequence) {
                pcmSince = position
                pcmSequence = sequence
            }
            return position - pcmSince < 5000L
        }
        if (!worker.inputEnded && !worker.unavailable && watchdog.expired(position, playing, lastPacketMs,
                worker.packets.isNotEmpty() || (worker.decodedMs ?: Long.MIN_VALUE) > position)) {
            worker.unavailable = true
            stop()
        }
        return true
    }

    fun start() { handler.post(this) }
    fun stop() { handler.removeCallbacks(this) }

    override fun run() {
        if (worker.closed || worker.unavailable || worker.fallback || worker.inputEnded) return
        var delay = 60L
        try {
            val selected = renderers.firstNotNullOfOrNull { it.stream }
            if (selected != null) {
                if (stream !== selected) {
                    reader = CaptionQueueReader.open(selected)
                    if (reader != null) stream = selected
                }
                reader?.let {
                    val more = it.copy(positionUs, periodUs, worker.packets)
                    it.lastCopiedMs?.let { pts -> lastPacketMs = pts }
                    if (more) delay = 10L
                    else if (atEnd && it.exhausted && it.lastCopiedMs != null) worker.inputEnded = true
                }
            }
        } catch (failure: Exception) {
            // Unknown stream layout or a format which cannot be decoded independently.
            DebugLogger.logDeferred("CAPTION_PCM_FALLBACK", "queue=${failure.javaClass.simpleName}")
            worker.unavailable = true
            return
        }
        if (!worker.closed && !worker.inputEnded) handler.postDelayed(this, delay)
    }
}

// Media3 1.8.0 exposes FLAG_PEEK only at the playback read index. Keep the private
// layout dependency here (the app keeps androidx.media3.** in proguard-rules.pro).
// Never seek/skip the player queue, even temporarily. A new reader can start at any
// retained sample, e.g. when enabling captions late or seeking inside the buffer.
internal class CaptionQueueReader(private val queue: SampleQueue, private val offsetUs: Long = 0) {
    companion object {
        private fun Any.field(name: String): Any =
            checkNotNull(javaClass.getDeclaredField(name).apply { isAccessible = true }.get(this))
        private fun key(name: String) = SampleQueue::class.java.getDeclaredField(name).apply { isAccessible = true }

        fun open(stream: Any, shift: Long = 0): CaptionQueueReader? {
            val queue = when (stream.javaClass.simpleName) {
                "SampleStreamImpl" -> {
                    val period = stream.field("this\$0")
                    (period.field("sampleQueues") as Array<*>)[stream.field("track") as Int]
                }
                "HlsSampleStream" -> {
                    val index = stream.field("sampleQueueIndex") as Int
                    if (index < 0) return null // HLS has not bound a queue yet.
                    (stream.field("sampleStreamWrapper").field("sampleQueues") as Array<*>)[index]
                }
                "ChunkSampleStream" -> stream.field("primarySampleQueue")
                "ClippingSampleStream" -> return open(stream.field("childStream"), shift)
                "TimeOffsetSampleStream" -> return open(stream.field("sampleStream"), shift + stream.field("timeOffsetUs") as Long)
                else -> error("Unsupported caption stream")
            }
            return CaptionQueueReader(queue as SampleQueue, shift)
        }
    }

    private val first = key("relativeFirstIndex")
    private val timestamps = key("timesUs")
    private val offsets = key("offsets")
    private val sizes = key("sizes")
    private val flags = key("flags")
    private val metadata = key("sharedSampleMetadata").get(queue)
    private val span = metadata.javaClass.getDeclaredMethod("get", Int::class.java).apply { isAccessible = true }
    private val format = SampleQueue::class.java.declaredClasses.single { it.simpleName == "SharedSampleMetadata" }
        .getDeclaredField("format").apply { isAccessible = true }
    private val data = key("sampleDataQueue").get(queue)
    private val head = data.javaClass.getDeclaredField("firstAllocationNode").apply { isAccessible = true }
    private val read = data.javaClass.getDeclaredMethod("readData", head.type, Long::class.java,
        ByteArray::class.java, Int::class.java).apply { isAccessible = true }
    private var next = 0
    private var fromUs: Long? = null
    var lastCopiedMs: Long? = null
        private set
    var exhausted = false
        private set

    // Hold Media3's metadata lock for at most one small batch. The loader publishes
    // sample metadata under this lock only after all corresponding bytes are written.
    fun copy(positionUs: Long, periodUs: Long, out: ArrayBlockingQueue<CaptionPacket>): Boolean = synchronized(queue) {
        // Only skip retained history on initial attachment. Once transcription
        // starts, never jump past unread syllables while the worker catches up.
        val start = fromUs ?: (positionUs - 400_000L).also { fromUs = it }
        val firstIndex = queue.firstIndex
        val limit = queue.writeIndex
        val base = first.getInt(queue)
        val times = timestamps.get(queue) as LongArray
        val starts = offsets.get(queue) as LongArray
        val lengths = sizes.get(queue) as IntArray
        val bits = flags.get(queue) as IntArray
        // After an out-of-buffer seek the loader may finish cancelling after
        // this reader was attached. reset() then restarts absolute indices at 0.
        exhausted = false
        if (firstIndex == limit) {
            next = 0
            return false
        }
        next = if (next > limit) firstIndex else maxOf(next, firstIndex)
        var budget = 128 * 1024
        var node = head.get(data)
        repeat(24) {
            if (next >= limit) {
                exhausted = true
                return false
            }
            val i = (base + next - firstIndex) % times.size
            val pts = times[i] + periodUs + offsetUs
            if (pts > positionUs + 30_000_000L || out.remainingCapacity() == 0) return false
            if (pts >= start && lengths[i] > 0) {
                check(bits[i] and (C.BUFFER_FLAG_ENCRYPTED or C.BUFFER_FLAG_HAS_SUPPLEMENTAL_DATA) == 0)
                val f = format.get(span.invoke(metadata, next)) as Format
                check(f.drmInitData == null && lengths[i] <= 65536)
                val bytes = ByteArray(lengths[i])
                node = read.invoke(null, node, starts[i], bytes, bytes.size)
                if (!out.offer(CaptionPacket(f, pts, bytes))) return false
                lastCopiedMs = pts / 1000L
                budget -= bytes.size
            }
            next++
            if (budget <= 0) return true
        }
        true
    }
}

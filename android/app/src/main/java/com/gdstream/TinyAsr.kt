package com.gdstream

// Each line is a sanitized TMDB name or title. Keep complete terms and
// measure actual UTF-8 bytes, including separators, before entering JNI.
internal class CaptionContext(characters: String = "", actors: String = "", titles: String = "") {
    var terms = 0
        private set

    private fun encode(source: String, separator: String): ByteArray {
        val kept = StringBuilder()
        var remaining = 4096
        for (line in source.lineSequence()) {
            val term = line.trim()
            if (term.isEmpty() || '\u0000' in term) continue
            val bytes = term.toByteArray()
            val needed = bytes.size + if (kept.isEmpty()) 0 else separator.length
            if (needed > remaining) {
                if (kept.isNotEmpty()) break
                // A caller may supply one long, unseparated source. Prefer its
                // last word boundary and never cut through a UTF-8 sequence.
                var end = remaining
                while ((bytes[end].toInt() and 0xc0) == 0x80) end--
                val prefix = String(bytes, 0, end, Charsets.UTF_8)
                terms++
                return prefix.substringBeforeLast(' ').toByteArray()
            }
            remaining -= needed
            if (kept.isNotEmpty()) kept.append(separator)
            kept.append(term)
            terms++
        }
        return kept.toString().toByteArray()
    }

    val cast = encode(actors, "\n")
    val names = encode(titles, "\n")
    val roles = encode(characters, " / ").takeIf { terms > 0 }
}

internal interface CaptionNative {
    fun load(pack: String, vad: String): Long
    fun start(models: Long, code: String, roles: ByteArray?, cast: ByteArray, titles: ByteArray): Long
    fun stop(session: Long)
    fun free(models: Long)
}

internal object TinyAsr : CaptionNative {
    init { System.loadLibrary("gdcore") }
    external fun version(): Int
    external override fun load(pack: String, vad: String): Long
    external override fun start(models: Long, code: String, roles: ByteArray?, cast: ByteArray, titles: ByteArray): Long
    external fun push(session: Long, pcm: FloatArray, count: Int): ByteArray?
    external fun finish(session: Long): ByteArray?
    external fun lastVoice(session: Long): Long
    external fun reset(session: Long): Boolean
    external override fun stop(session: Long)
    external override fun free(models: Long)
}

// The monitor protects model lifetime across the playback and microphone workers.
// Resolve TinyAsr lazily so
// constructing the player never attempts to load an unavailable ABI.
internal class CaptionEngine(private val backend: () -> CaptionNative = { TinyAsr }) {
    private var selection: CaptionSelection? = null
    private var hints: CaptionContext? = null
    private var models = 0L
    private var session = 0L

    @Synchronized fun acquire(files: CaptionSelection, context: CaptionContext): Long {
        if (selection == files && context === hints && session != 0L) return session
        close()
        val api = backend()
        models = api.load(files.model.path, files.vad.path)
        check(models != 0L) { "Invalid caption pack" }
        try {
            session = api.start(models, files.code, context.roles, context.cast, context.names)
            check(session != 0L) { "Cannot initialize captions" }
            selection = files
            hints = context
            return session
        } catch (failure: Throwable) {
            close()
            throw failure
        }
    }

    // Each CSession owns an Arc to its weights. Borrow the playback model under
    // the same mutex as close/acquire, then run with independent VAD and bias.
    // Never hold the mutex during recording or touch the player's stream.
    fun <T> withVoice(files: CaptionSelection, context: CaptionContext, run: (Long) -> T): T {
        val api = backend()
        fun start(handle: Long) = api.start(handle, files.code, context.roles, context.cast, context.names)
            .also { check(it != 0L) }
        val shared = synchronized(this) { if (selection == files) start(models) else null }
        val owned = if (shared == null) api.load(files.model.path, files.vad.path).also { check(it != 0L) } else 0L
        try {
            val mic = shared ?: start(owned)
            try {
                return run(mic)
            } finally {
                api.stop(mic)
            }
        } finally {
            if (owned != 0L) api.free(owned)
        }
    }

    @Synchronized fun close() {
        val oldSession = session
        val oldModels = models
        session = 0L
        models = 0L
        hints = null
        selection = null
        try {
            if (oldSession != 0L) backend().stop(oldSession)
        } finally {
            if (oldModels != 0L) backend().free(oldModels)
        }
    }
}

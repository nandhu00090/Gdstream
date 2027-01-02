package com.gdstream

// Each line is one sanitized TMDB name or title. The C API filters common
// tokens internally and does not expose its graph size.
internal class CaptionContext(characters: String = "", actors: String = "", titles: String = "") {
    val terms = listOf(characters, actors, titles).sumOf { it.lineSequence().count(String::isNotBlank) }
    // The highest-weight source considers adjacent word pairs. A standalone
    // separator prevents it inventing a full name across two different roles.
    val roles = if (terms == 0) null else characters.replace("\n", " / ").toByteArray()
    val cast = actors.toByteArray()
    val names = titles.toByteArray()
}

internal object TinyAsr {
    init { System.loadLibrary("gdcore") }
    external fun version(): Int
    external fun load(pack: String, vad: String): Long
    external fun start(models: Long, code: String, roles: ByteArray?, cast: ByteArray, titles: ByteArray): Long
    external fun push(session: Long, pcm: FloatArray, count: Int): ByteArray?
    external fun finish(session: Long): ByteArray?
    external fun stop(session: Long)
    external fun free(models: Long)
}

package com.gdstream

internal object TinyAsr {
    init { System.loadLibrary("gdcore") }
    external fun version(): Int
    external fun load(pack: String, vad: String): Long
    external fun start(models: Long, code: String): Long
    external fun push(session: Long, pcm: FloatArray, count: Int): ByteArray?
    external fun finish(session: Long): ByteArray?
    external fun stop(session: Long)
    external fun free(models: Long)
}

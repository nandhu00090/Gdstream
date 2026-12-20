package com.gdstream

import okhttp3.Call
import java.util.WeakHashMap

/** Only direct Media3 reads. The pooled RN client also serves unrelated app traffic.
 * A cancelled factory must reject late retries even if the same URL is reopened.
 * Weak keys avoid retaining finished responses or released data sources. */
internal class PlaybackCalls {
    private class Source(val url: String) {
        val calls = WeakHashMap<Call, Unit>()
        var stopped = false
    }
    private val sources = WeakHashMap<Source, Unit>()

    fun factory(url: String, client: Call.Factory): Call.Factory {
        val source = Source(url)
        synchronized(sources) { sources[source] = Unit }
        return Call.Factory { request ->
            val call = client.newCall(request)
            val stopped = synchronized(sources) {
                if (!source.stopped) source.calls[call] = Unit
                source.stopped
            }
            if (stopped) call.cancel()
            call
        }
    }

    fun cancel(url: String) {
        val stale = synchronized(sources) {
            sources.keys.filter { it.url == url && !it.stopped }.flatMap { source ->
                source.stopped = true
                source.calls.keys.toList()
            }
        }
        stale.forEach { it.cancel() }
    }
}

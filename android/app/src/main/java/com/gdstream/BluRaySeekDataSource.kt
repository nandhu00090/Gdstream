package com.gdstream

import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException
import java.io.IOException
import java.io.InterruptedIOException

internal class BluRaySeekCancelled : InterruptedIOException("Blu-ray player replaced")

/** Keep retries inside open so Media3 cannot replace the requested CLPI offset
 * with the previous ExtractorInput cursor. A transport retry and an auth retry
 * each have a separate, single-use budget. */
internal class BluRaySeekDataSource(
    private val upstream: DataSource,
    private val current: () -> Boolean = { true },
    private val renewal: PlaybackRenewal? = null
) : DataSource by upstream {
    private fun checkOwner() {
        if (!current()) throw BluRaySeekCancelled()
        if (Thread.currentThread().isInterrupted) throw InterruptedIOException("Blu-ray seek interrupted")
    }

    override fun open(dataSpec: DataSpec): Long {
        val revision = renewal?.version
        var retried = false
        var renewed = false
        while (true) {
            checkOwner()
            try {
                val length = upstream.open(dataSpec)
                checkOwner()
                return length
            } catch (error: IOException) {
                checkOwner()
                val http = error as? InvalidResponseCodeException
                val status = http?.responseCode
                val auth = status == 403 && !renewed && renewal != null && revision != null &&
                    http.headerFields.keys.none { it?.equals("X-Onyx-Range-Exhausted", true) == true }
                if (!auth && (retried || renewed || (status != null && status !in RETRYABLE))) {
                    val action = if (retried || renewed) "reopen" else "open"
                    throw BluRaySeekException("could not $action byte ${dataSpec.position}", error)
                }
                upstream.close()
                checkOwner()
                if (auth) {
                    renewed = true
                    try {
                        checkNotNull(renewal).awaitReplacement(checkNotNull(revision), ::checkOwner)
                    } catch (failure: IOException) {
                        checkOwner()
                        throw BluRaySeekException("authorization unavailable", failure)
                    }
                } else {
                    retried = true
                }
                checkOwner()
                DebugLogger.logDeferred("ISO_CLPI_REOPEN", "retrying proxy range at byte=${dataSpec.position}")
            }
        }
    }

    private companion object {
        val RETRYABLE = setOf(408, 500, 502, 504)
    }
}

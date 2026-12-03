package com.gdstream

import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException
import java.io.IOException
import java.io.InterruptedIOException

/** Keep failed range opens inside this call. ProgressiveMediaPeriod otherwise copies the
 * previous ExtractorInput's byte cursor into its next load while retaining the new seek time. */
internal class BluRaySeekDataSource(private val upstream: DataSource) : DataSource by upstream {
    override fun open(dataSpec: DataSpec): Long {
        try {
            return upstream.open(dataSpec)
        } catch (error: IOException) {
            val status = (error as? InvalidResponseCodeException)?.responseCode
            if (status != null && status !in setOf(408, 500, 502, 504)) {
                throw BluRaySeekException("could not open byte ${dataSpec.position}", error)
            }
            if (Thread.currentThread().isInterrupted) throw error
        }

        try {
            upstream.close()
            if (Thread.currentThread().isInterrupted) throw InterruptedIOException("Blu-ray seek cancelled")
            DebugLogger.log("ISO_CLPI_REOPEN", "retrying proxy range at byte=${dataSpec.position}")
            return upstream.open(dataSpec)
        } catch (error: IOException) {
            throw BluRaySeekException("could not reopen byte ${dataSpec.position}", error)
        }
    }
}

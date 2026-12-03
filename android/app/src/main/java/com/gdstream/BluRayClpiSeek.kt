package com.gdstream

import java.io.IOException

internal class BluRaySeekException(detail: String, cause: IOException? = null) :
    IOException("Blu-ray seek failed: $detail", cause)

/** The seek map and the TS clock must resolve a presentation time against the same CLPI index. */
internal class BluRayClpiSeek(private val points: List<BluRayPoint>) {
    private var pending: BluRayPoint? = null
    private var requestedUs = 0L
    private var redirected = false

    fun floorIndex(timeUs: Long): Int {
        val i = points.binarySearchBy(timeUs) { it.timeUs }
        return if (i >= 0) i else (-i - 2).coerceAtLeast(0)
    }

    fun begin(position: Long, timeUs: Long): BluRayPoint {
        // Initial discovery needs the PAT/PMT at byte zero even if the first indexed RAP is later.
        val point = if (position == 0L && timeUs == 0L) BluRayPoint(0, 0) else points[floorIndex(timeUs)]
        requestedUs = timeUs
        pending = point
        redirected = false
        return point
    }

    /** Called before consuming packets. After arrival, ordinary partial-body retries keep their cursor. */
    fun requiredReopen(actualPosition: Long): Long? {
        val target = pending ?: return null
        // A missing section of the index must not turn a seek into minutes of linear decoding.
        if (kotlin.math.abs(requestedUs - target.timeUs) > 30_000_000L)
            throw BluRaySeekException("no nearby CLPI access point for requestedUs=$requestedUs pointUs=${target.timeUs}")
        if (actualPosition == target.position) {
            pending = null
            return null
        }
        if (redirected) throw BluRaySeekException("expected byte ${target.position}, reopened $actualPosition")
        redirected = true
        return target.position
    }
}

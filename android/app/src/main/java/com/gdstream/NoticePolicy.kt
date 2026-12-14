package com.gdstream

import java.security.MessageDigest

internal enum class NoticeChannel(val id: String, val label: String, val high: Boolean) {
    TITLES("onyx_new_releases", "New movies and series", true),
    PROGRESS("onyx_downloads_progress", "Download progress", false),
    COMPLETE("onyx_downloads_complete", "Download results", true),
    UPDATES("onyx_updates", "Onyx updates", true),
    PLAYBACK("onyx_playback_service", "Video playback", false)
}

/** No source URL, file path, credentials or arbitrary intent data in a notification route. */
internal data class NoticeRoute(val kind: String, val target: String = "") {
    fun acceptsTransfer(status: String, suspended: Boolean): Boolean = when {
        suspended -> status in setOf("paused", "error") && kind in setOf("resume", "cancel")
        else -> status == "downloading" && kind in setOf("pause", "cancel")
    }
    val isUpdate get() = kind == "update" || kind == "install"
    val action get() = "com.gdstream.notice.$kind.$target"

    companion object {
        private val allowed = Regex("""com\.gdstream\.notice\.(details|play|savedDetails|savedPlay|resume|cancel|pause)\.([0-9a-f]{16})""")
        fun parse(action: String?): NoticeRoute? {
            val value = action ?: return null
            for (kind in listOf("home", "downloads", "update", "install")) {
                val route = NoticeRoute(kind)
                if (route.action == value) return route
            }
            val match = allowed.matchEntire(value) ?: return null
            return NoticeRoute(match.groupValues[1], match.groupValues[2])
        }
    }
}

internal fun downloadNoticeKey(id: String) = MessageDigest.getInstance("SHA-256").digest(id.toByteArray())
    .take(8).joinToString("") { "%02x".format(it) }

private val privateText = Regex("""(?i)://|workers\.dev|x-gd-shield|authorization|bearer\s|cookie|[?&](token|key|sig|auth)|\b(?:ya29\.|1//|eyJ)|[\w-]{40,}""")
internal fun noticeText(text: String, fallback: String): String {
    if (text.isBlank() || privateText.containsMatchIn(text) || LogRedactor.redact(text) != text) return fallback
    return text.replace(Regex("""[\p{Cc}\p{Cf}]"""), " ").trim().take(144).ifBlank { fallback }
}

// Only a TMDB image filename can be used to construct a request on the configured proxy.
internal fun noticeArtwork(value: String): String? = value.substringAfterLast('/').takeIf {
    it.matches(Regex("""[A-Za-z0-9_-]{1,96}\.(?:jpg|jpeg|webp|png)"""))
}

package com.gdstream

/** Keep these patterns in sync with redactLog in src/utils/debugMode.ts. */
internal object LogRedactor {
    private const val MASK = "[redacted]"
    private val proxyToken = Regex("""onyx_[a-fA-F0-9]{32}""")
    private val userInfo = Regex("""(?i)(\b[a-z][a-z0-9+.-]*://)[^/\s?#]+@""")
    private val query = Regex("""(?i)([?&;](?:x-plex-token|token|auth|key|sig|signature|expires|access_token|id_token|refresh_token)=)[^&#\s"']*""")
    private val header = Regex("""(?i)(\b(?:authorization|(?:set-)?cookie|x-onyx-key|x-gd-shield|x-plex-token)["']?\s*[:=]\s*)[^\r\n]*""")
    private val nested = Regex("""(?i)\b(?:authorization|(?:set-)?cookie|x-onyx-key|x-gd-shield|x-plex-token|auth_?token|id_?token|refresh_?token|access_?token|password|api_?key)\\+"[ \t]*:[^\r\n]*""")
    private val field = Regex("""(?i)(\b(?:auth_?token|id_?token|refresh_?token|access_?token|password|api_?key)["']?\s*[:=]\s*)(?:"(?:[^"\\\r\n]++|\\.)*+"?|'(?:[^'\\\r\n]++|\\.)*+'?|[^\s,}&]+)""")
    private val bearer = Regex("""(?i)(\bbearer[ \t]+)[^\s"',;]+""")
    private val jwt = Regex("""\beyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*){0,2}""")

    fun redact(text: String): String {
        // Fail closed on nested, stringified JSON without splitting escaped passwords.
        var safe = if ("\\\"" in text) nested.replace(text, MASK) else text
        if ("onyx_" in safe) safe = proxyToken.replace(safe, MASK)
        if ("://" in safe) safe = userInfo.replace(safe) { it.groupValues[1] + MASK + "@" }
        safe = query.replace(safe) { it.groupValues[1] + MASK }
        safe = header.replace(safe) { it.groupValues[1] + MASK }
        safe = field.replace(safe) { it.groupValues[1] + MASK }
        safe = bearer.replace(safe) { it.groupValues[1] + MASK }
        return jwt.replace(safe, MASK)
    }
}

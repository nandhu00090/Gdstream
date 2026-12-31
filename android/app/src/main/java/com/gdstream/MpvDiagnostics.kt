package com.gdstream

/** Do not log free-form FFmpeg strings. Keep diagnostic phrases, numeric
 * status/offsets and severity, even when the line also contains a signed URL. */
internal class MpvDiagnostics {
    private val recent = java.util.ArrayDeque<String>()

    @Synchronized fun add(message: String) {
        if (recent.size == 5) recent.removeFirst()
        recent.addLast(message)
    }

    fun warning(line: String) {
        val source = line.substringBefore(' ')
        if (!prefix.matches(source)) return
        val detail = diagnostic.findAll(line.substringAfter(' ')).take(3).joinToString(", ") { it.value }
        add(source + " " + detail.ifEmpty { "unclassified" })
    }

    @Synchronized fun summary() = recent.joinToString(" | ")

    private companion object {
        val prefix = Regex("""(ffmpeg|stream|http|lavf)/(warn|error)""")
        val diagnostic = Regex(
            """HTTP(?:/[\d.]{1,4})? (?:error )?[1-5]\d\d\b|(?:Will reconnect|Failed to reconnect) at \d{1,19}(?: in \d{1,5} second\(s\))?|""" +
            """Stream ends prematurely at \d{1,19}(?:, should be \d{1,19})?|Connection (?:reset by peer|refused|timed out|failed)|""" +
            """Network is unreachable|No route to host|Broken pipe|Input/output error|End of file|(?:Read|Seek) failed|Failed to open|""" +
            """Invalid data found when processing input|Failed to resolve hostname|TLS handshake failed|Server returned [1-5]\d\d\b|""" +
            """Operation timed out|I/O error|protocol not found|partial file|Invalid argument|Permission denied""",
            RegexOption.IGNORE_CASE)
    }
}

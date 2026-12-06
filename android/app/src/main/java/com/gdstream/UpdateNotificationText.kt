package com.gdstream

private val listMarker = Regex("""^(?:[-*+•]|\d+[.)])\s+""")
private val markdownLink = Regex("""\[([^\]]+)]\([^)]+\)""")

internal fun updateBulletLines(notes: String): List<String> = notes.lineSequence()
    .map { it.trim() }
    .filter { it.isNotEmpty() && !it.startsWith("#") }
    .map { it.replaceFirst(listMarker, "").replace(markdownLink, "$1").replace("**", "").replace("`", "").trim() }
    .filter { it.isNotBlank() }
    .distinct().take(4)
    .map { "• " + if (it.length > 140) it.take(139).trimEnd() + "…" else it }
    .toList()

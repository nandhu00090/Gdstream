package com.gdstream

import java.io.ByteArrayOutputStream
import org.junit.Assert.*
import org.junit.Test

class ArchiveHttpPolicyTest {
    @Test fun preflightUsesOnePolicyEvenBeforeHlsLengthIsKnown() {
        for (size in listOf(25L, null)) {
            fun rejected(method: String, range: String?, code: Int): String {
                val out = ByteArrayOutputStream()
                assertFalse(acceptArchiveRequest(method, range, size, out))
                return out.toString("US-ASCII").also {
                    assertTrue(it.startsWith("HTTP/1.1 $code "))
                    assertTrue(it.endsWith("\r\n\r\n"))
                }
            }
            for (method in listOf("PUT", "POST", "DELETE", "OPTIONS")) {
                assertTrue(rejected(method, null, if (method == "OPTIONS") 200 else 405)
                    .contains("Allow: GET, HEAD, OPTIONS"))
            }
            for (bad in listOf("multiple", "bytes=-0", "bytes=9-3", "bytes=0-1,4-5", "bytes=-")) {
                val response = rejected("GET", bad, 416)
                assertEquals(size != null, response.contains("Content-Range: bytes */25"))
            }
            for (range in listOf(null, "bytes=8-", "bytes=-2", "bytes=2-5")) {
                assertTrue(acceptArchiveRequest("GET", range, size, ByteArrayOutputStream()))
            }
            assertTrue(acceptArchiveRequest("HEAD", "bytes=50-", size, ByteArrayOutputStream()))
        }
    }

    @Test fun shieldRedactionIncludesMixedCaseHeadersAndEscapedJson() {
        for (input in listOf("X-GD-Shield: sample", "x-gD-sHiElD=sample",
            """{"x-gd-shield":"sample"}""", """{\"X-GD-Shield\":\"sample\"}""")) {
            val safe = LogRedactor.redact(input)
            assertFalse(safe.contains("sample"))
            assertTrue(safe.contains("[redacted]"))
        }
    }
}

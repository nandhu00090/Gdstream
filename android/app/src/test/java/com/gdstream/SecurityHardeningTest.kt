package com.gdstream

import com.gdstream.SigningIdentity.Signers
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class SecurityHardeningTest {
    @Test fun signerChecksRequireFullSetsOrForwardRotation() {
        val original = Signers(setOf("a"))
        val rotated = Signers(setOf("b"), listOf("a", "b"))
        val other = Signers(setOf("c"), listOf("a", "c"))
        val multiple = Signers(setOf("a", "b"))
        assertTrue(original.canReplace(original))
        assertTrue(rotated.canReplace(original))
        assertFalse(original.canReplace(rotated))
        assertFalse(other.canReplace(rotated))
        assertFalse(Signers(emptySet()).matches(emptySet()))
        assertFalse(multiple.matches(original.current))
        assertFalse(multiple.canReplace(original))
        assertFalse(rotated.canReplace(multiple))
        assertTrue(multiple.canReplace(Signers(setOf("b", "a"))))
    }

    @Test fun redactsBeforeDiskCrashAndExportWhilePreservingPaths() {
        val file = File.createTempFile("onyx-redaction", ".txt").apply { deleteOnExit() }
        val store = DebugLogStore(file)
        val message = listOf(
            "https://private:user-secret@host/media?sig=sig-secret&part=2&access_token=access-secret",
            "cookie: sid=cookie-secret; other=cookie-secret",
            "Set-Cookie: sid=cookie-secret", "X-Onyx-Key: key-secret",
            "Authorization: Basic auth-secret", "Bearer bearer-secret", "eyJabc.abc.jwt-secret",
            """{"idToken":"id-secret","refreshToken":"refresh-secret","password":"a \"word, pass-secret","apiKey":"api-secret"}"""
        ).joinToString("\n")
        store.append("APP_BOOT", message)
        store.appendCrash(message)
        for (text in listOf(file.readText(), store.capture().text, store.recent())) {
            assertFalse(text.contains("-secret"))
            assertTrue(text.contains("host/media?sig=[redacted]&part=2"))
        }
        assertEquals(LogRedactor.redact(message), LogRedactor.redact(LogRedactor.redact(message)))
    }

    @Test fun legacyClipboardSnapshotsAndPreviewsAreRedactedOnRead() {
        val file = File.createTempFile("onyx-legacy", ".txt").apply { deleteOnExit() }
        file.writeText("Cookie: session=legacy-secret\n{\"password\":\n  \"multiline-secret\"}")
        DebugLogger.attach(DebugLogStore(file))
        assertFalse(DebugLogger.snapshot().contains("-secret"))
        assertFalse(DebugLogger.recent().contains("-secret"))
    }
}

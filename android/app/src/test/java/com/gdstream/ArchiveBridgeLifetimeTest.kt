package com.gdstream

import org.junit.Assert.*
import org.junit.Test

class ArchiveBridgeLifetimeTest {
    @Test fun aReboundUrlInvalidatesOnlyThePreviousSeekLease() {
        val url = ArchiveProxyStreams.prepare("http://127.0.0.1/zip/lease-rebind/movie.m2ts", ProxyAccess())
        try {
            val prior = checkNotNull(ArchiveProxyStreams.bindPlayer(url) {})
            val current = checkNotNull(ArchiveProxyStreams.playerLease(url))
            assertTrue(current())
            val replacement = checkNotNull(ArchiveProxyStreams.bindPlayer(url) {})
            val next = checkNotNull(ArchiveProxyStreams.playerLease(url))
            prior.close()
            assertFalse(current())
            assertTrue(next())
            replacement.close()
            assertFalse(next())
        } finally {
            ArchiveProxyStreams.stop(url)
            ArchiveProxyStreams.registry.resumePlayback("lease-rebind")
        }
    }

    @Test fun activeTransferAndHotHandlesSurviveIdleEntryEviction() {
        val cache = RegistrationCache<ProxyAccess>(3, 6L, { 2L }, { it.inUse() })
        val grant = ProxyAccess()
        val lease = ProxyAccess.Download()
        lease.sign("http://127.0.0.1/zip/a/title", grant)
        cache["a"] = grant
        cache["b"] = ProxyAccess()
        cache["c"] = ProxyAccess()
        assertNotNull(cache["b"])
        cache["d"] = ProxyAccess()
        assertNull(cache["c"])
        assertNotNull(cache["b"])
        repeat(1000) { cache[it.toString()] = ProxyAccess() }
        assertEquals(3, cache.values.size)
        assertTrue(grant in cache.values)
        lease.close()
        cache["last"] = ProxyAccess()
        assertNull(cache["a"])
    }

    @Test fun largeDiscPointTablesAreEvictedBeforeCountLimit() {
        val cache = RegistrationCache<Int>(512, 12L, { it.toLong() }, { false })
        cache["old"] = 9
        cache["hot"] = 2
        cache["new"] = 7
        assertNull(cache["old"])
        assertEquals(listOf(2, 7), cache.values)
    }

    @Test fun zipRecordsHaveAggregateAndIndividualLimitsAcrossRestart() {
        val dir = java.nio.file.Files.createTempDirectory("index-test").toFile()
        try {
            val cache = ZipIndexCache(dir, 3, 8, 5)
            cache["member-v3-a"] = "1234"
            cache["member-v3-b"] = "1234"
            java.io.File(dir, "member-v3-a.json").setLastModified(1000)
            cache["member-v3-c"] = "123"
            cache["member-v3-d"] = "123456"
            val restored = ZipIndexCache(dir)
            assertNull(restored["member-v3-a"])
            assertNull(restored["member-v3-d"])
            assertEquals("1234", restored["member-v3-b"])
            assertEquals("123", restored["member-v3-c"])
        } finally { dir.deleteRecursively() }
    }

    @Test fun delayedStopAndTransferCannotAffectNewerPlaybackEvenForSameId() {
        val url = "http://127.0.0.1:8080/zip/owner-test/title.mkv"
        val grant = ProxyAccess()
        val a = ArchiveProxyStreams.prepare(url, grant)
        val old = ArchiveProxyStreams.claimExternal(a)
        val token = java.net.URI(a).path.split('/')[3]
        assertNotNull(ArchiveProxyStreams.transferClock("owner-test", token))
        val b = ArchiveProxyStreams.prepare(url, grant)
        val fresh = ArchiveProxyStreams.claimExternal(b)
        assertNull(ArchiveProxyStreams.transferClock("owner-test", token))
        ArchiveProxyStreams.releaseExternal(old) { fail() }
        assertEquals(fresh, ArchiveProxyStreams.external?.generation)
        val c = ArchiveProxyStreams.prepare(url, grant)
        ArchiveProxyStreams.releaseExternal(fresh) { fail() }
        assertTrue(ArchiveProxyStreams.ownsEntry("owner-test"))
        ArchiveProxyStreams.stop(c)
    }

    @Test fun staleProbeCannotLaunchOrReportFailure() {
        val gate = ExternalLaunch()
        val a = gate.next()
        val b = gate.next()
        assertFalse(gate.dispatch(a) { fail() })
        assertTrue(gate.dispatch(b) {})
        gate.next()
        assertFalse(gate.dispatch(b) { fail() })
    }

    @Test fun watchdogStopsAfter120SecondsWithoutTransferredBytesEvenWithZombieClients() {
        var clock = 0L
        val bridge = ArchiveBridgeLifetime { clock }
        bridge.launched()
        bridge.transferred(188)
        clock = 119_999
        assertFalse(bridge.canStop())
        bridge.transferred(0)
        clock = 120_000
        assertTrue(bridge.canStop())
        bridge.transferred(65536)
        clock += 119_999
        assertFalse(bridge.canStop())
        clock++
        assertTrue(bridge.canStop())
        bridge.launched()
        assertFalse(bridge.canStop())
    }

    @Test fun chooserGetsGraceButHeadAndOptionsCannotExtendIt() {
        var clock = 0L
        val bridge = ArchiveBridgeLifetime { clock }
        bridge.launched()
        val head = "HTTP/1.1 200 OK\r\nContent-Length: 41000000000\r\n\r\n".toByteArray()
        val counter = HttpBodyCounter()
        bridge.transferred(counter.bodyBytes(head, 0, head.size).toLong())
        clock = 60_000
        assertFalse(bridge.canStop())
        clock = 120_000
        assertTrue(bridge.canStop())
        bridge.launched()
        val combined = head + ByteArray(188)
        val body = HttpBodyCounter()
        assertEquals(0, body.bodyBytes(combined, 0, 20))
        bridge.transferred(body.bodyBytes(combined, 20, combined.size - 20).toLong())
        clock += 120_000
        assertTrue(bridge.canStop())
    }

    @Test fun fullReloadSupersedesOnlyTheSameStreamAndShutdownCancelsAllWork() {
        val registry = ProxyStreamRegistry()
        val cancelled = ArrayList<String>()
        val old = registry.register("disc", true) { cancelled.add("old") }
        registry.register("disc", false) { cancelled.add("probe") }
        registry.register("other", true) { cancelled.add("other") }
        registry.register("disc", true) { cancelled.add("new") }
        assertEquals(listOf("old"), cancelled)
        old.close() // Finishing the old handler must not unregister its replacement.
        registry.cancelStream("disc", "external handoff")
        assertEquals(listOf("old", "probe", "new"), cancelled)
        registry.stopAll("Recents / idle timeout")
        assertEquals(listOf("old", "probe", "new", "other"), cancelled)
        assertThrows(java.io.InterruptedIOException::class.java) { registry.register("zombie", true) {} }
        registry.resume()
        registry.register("next", true) { cancelled.add("next") }
        registry.stopAll("stop")
        assertEquals("next", cancelled.last())
    }
}

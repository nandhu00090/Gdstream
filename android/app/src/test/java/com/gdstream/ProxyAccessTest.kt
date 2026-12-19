package com.gdstream

import java.net.URI
import org.junit.Assert.*
import org.junit.Test

class ProxyAccessTest {
    private val raw = "http://127.0.0.1:8080/hls/disc/dvd.m3u8?muxed=1"
    private fun token(url: String) = URI(url).rawPath.split('/')[3]

    @Test fun registrationGrantsAreRandomScopedExpiringAndRedacted() {
        var now = 0L
        val entry = ProxyAccess { now }
        val grant = entry.probeToken()
        assertTrue(grant.matches(Regex("onyx_[0-9a-f]{32}")))
        assertNull(entry.authorize(null))
        assertNull(entry.authorize(""))
        assertNull(entry.authorize(ProxyAccess().probeToken()))
        assertNull(ProxyAccess().authorize(grant))
        assertEquals(ProxyAccess.Kind.PROBE, entry.authorize(grant))
        val link = ProxyAccess.path(raw, grant)
        assertEquals(raw, ProxyAccess.path(link, null))
        assertFalse(LogRedactor.redact(link).contains(grant))
        assertTrue(LogRedactor.redact(link).contains("dvd.m3u8?muxed=1"))
        now += 301_000_000_000
        assertNull(entry.authorize(grant))
        assertNotEquals(grant, entry.probeToken())
    }

    @Test fun everyRelativeHlsChildRetainsThePlaybackGrantUntilStop() {
        val entry = ProxyAccess()
        val first = ArchiveProxyStreams.prepare(raw, entry)
        try {
            val second = ArchiveProxyStreams.prepare(first, entry)
            assertNotEquals(token(first), token(second))
            assertNull(entry.authorize(token(first)))
            ArchiveProxyStreams.stop(first)
            for (child in listOf("audio_1.m3u8", "dvd_sub_0_0.vtt", "dvd_22.ts?muxed=1", "seg_42.ts")) {
                val link = URI(second).resolve(child).toString()
                assertEquals("disc", ArchiveProxyStreams.streamId(link))
                assertEquals(ProxyAccess.Kind.PLAYBACK, entry.authorize(token(link)))
            }
            ArchiveProxyStreams.stop(second)
            assertNull(entry.authorize(token(second)))
        } finally { ArchiveProxyStreams.stopAll("test"); ArchiveProxyStreams.registry.resume() }
    }

    @Test fun downloadSurvivesPlayerTeardownAndReleasesItsOwnGrant() {
        val entry = ProxyAccess()
        val url = "http://127.0.0.1:9/zip/disc/Movie%20One.m2ts?offline=m2ts#1:source"
        val lease = ProxyAccess.Download()
        val download = lease.sign(url, entry)
        val play = ArchiveProxyStreams.prepare(url, entry)
        assertEquals(url, ProxyAccess.path(download, null))
        val view = ArchiveProxyStreams.bindPlayer(play) {}!!
        view.close()
        assertNull(entry.authorize(token(play)))
        ArchiveProxyStreams.bindPlayer(play) {}!!
        assertEquals(ProxyAccess.Kind.PLAYBACK, entry.authorize(token(play)))
        ArchiveProxyStreams.stopAll("service stopped")
        ArchiveProxyStreams.registry.resume()
        assertNull(entry.authorize(token(play)))
        assertEquals(ProxyAccess.Kind.DOWNLOAD, entry.authorize(token(download)))
        lease.close()
        assertNull(entry.authorize(token(download)))
    }

    @Test fun onlyAnAcceptedViewCanReplaceTheDockedStream() {
        val grant = ProxyAccess()
        val streams = ArchiveProxyStreams
        var releases = 0
        try {
            val first = streams.reserve(raw, grant)
            assertTrue(grant.inUse())
            assertNull(grant.authorize(token(first)))
            val a = streams.bindPlayer(first) { releases++ }!!
            val abandoned = streams.reserve(raw, grant)
            val winner = streams.reserve(raw, grant)
            streams.stop(abandoned) { releases++ }
            assertNull(streams.bindPlayer(abandoned) { releases++ })
            assertEquals(ProxyAccess.Kind.PLAYBACK, grant.authorize(token(first)))
            assertEquals(0, releases)
            val c = streams.bindPlayer(winner) { releases++ }!!
            a.close()
            streams.stop(first) { releases++ }
            assertEquals(1, releases)
            assertEquals(ProxyAccess.Kind.PLAYBACK, grant.authorize(token(winner)))
            c.close()
            streams.stop(winner) { releases++ }
            assertEquals(2, releases)
            assertFalse(grant.inUse())
        } finally { streams.stopAll("test"); streams.registry.resume() }
    }
}

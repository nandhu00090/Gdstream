package com.gdstream

import org.junit.Assert.*
import org.junit.Test
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager
import javax.net.ssl.X509TrustManager

class OnyxTrustManagerTest {
    // Use a currently valid public CA from the JVM. No network or private keys needed.
    private val chain = arrayOf(TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply {
        init(null as KeyStore?)
    }.trustManagers.filterIsInstance<X509TrustManager>().first().acceptedIssuers.first {
        runCatching { it.checkValidity() }.isSuccess
    })
    private val engine = SSLContext.getDefault().createSSLEngine("cdn.example", 443)

    private class RecordingManager : X509ExtendedTrustManager() {
        val peers = mutableListOf<Any>()
        var reject = false
        override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
        override fun checkClientTrusted(chain: Array<X509Certificate>, auth: String) = error("Unexpected client")
        override fun checkClientTrusted(chain: Array<X509Certificate>, auth: String, socket: Socket) { peers.add(socket) }
        override fun checkClientTrusted(chain: Array<X509Certificate>, auth: String, engine: SSLEngine) { peers.add(engine) }
        override fun checkServerTrusted(chain: Array<X509Certificate>, auth: String) =
            throw AssertionError("Lost TLS peer")
        override fun checkServerTrusted(chain: Array<X509Certificate>, auth: String, socket: Socket) {
            peers.add(socket)
            if (reject) throw CertificateException("Untrusted server")
        }
        override fun checkServerTrusted(chain: Array<X509Certificate>, auth: String, engine: SSLEngine) {
            peers.add(engine)
            if (reject) throw CertificateException("Untrusted server")
        }
    }

    @Test fun forwardsActualSocketAndEngineAndNeverRetriesRejectedPeers() {
        val platform = RecordingManager()
        val manager = OnyxTrustManager(platform, null) { _, _, _ -> error("Unexpected hostname fallback") }
        Socket().use { socket ->
            manager.checkServerTrusted(chain, "RSA", socket)
            manager.checkServerTrusted(chain, "RSA", engine)
            platform.reject = true
            assertThrows(CertificateException::class.java) { manager.checkServerTrusted(chain, "RSA", socket) }
            assertThrows(CertificateException::class.java) { manager.checkServerTrusted(chain, "RSA", engine) }
            assertEquals(listOf(socket, engine, socket, engine), platform.peers)
        }
    }

    @Test fun publicHostOverloadReturnsPlatformVerifiedChainAndPropagatesRejection() {
        val verified = chain.toList()
        val manager = OnyxTrustManager(RecordingManager(), null) { supplied, auth, host ->
            assertSame(chain, supplied)
            assertEquals("RSA", auth)
            if (host != "origin.example") throw CertificateException("Rejected host")
            verified
        }
        val method = manager.javaClass.getMethod("checkServerTrusted", chain.javaClass, String::class.java, String::class.java)
        assertSame(verified, method.invoke(manager, chain, "RSA", "origin.example"))
        assertThrows(CertificateException::class.java) { manager.checkServerTrusted(chain, "RSA", "other.example") }
    }

    @Test fun basicTrustManagerUsesHostForEachHopAndFailsClosedWithoutAPeer() {
        val basic = object : X509TrustManager by RecordingManager() {}
        val hosts = mutableListOf<String>()
        val manager = OnyxTrustManager(basic, null) { supplied, _, host ->
            hosts.add(host)
            supplied.toList()
        }
        val origin = object : Socket() {
            override fun getRemoteSocketAddress() = InetSocketAddress.createUnresolved("origin.example", 443)
        }
        origin.use { manager.checkServerTrusted(chain, "RSA", it) }
        manager.checkServerTrusted(chain, "RSA", engine)
        Socket().use { assertThrows(CertificateException::class.java) { manager.checkServerTrusted(chain, "RSA", it) } }
        assertThrows(CertificateException::class.java) {
            manager.checkServerTrusted(chain, "RSA", SSLContext.getDefault().createSSLEngine())
        }
        assertEquals(listOf("origin.example", "cdn.example"), hosts)
    }

    @Test fun customCaBlockStillAppliesAfterPlatformSuccessOnEveryServerPath() {
        val store = KeyStore.getInstance("JKS").apply {
            load(null, null)
            setCertificateEntry("user:test", chain.single())
        }
        val manager = OnyxTrustManager(RecordingManager(), store) { supplied, _, _ -> supplied.toList() }
        Socket().use { assertThrows(CertificateException::class.java) { manager.checkServerTrusted(chain, "RSA", it) } }
        assertThrows(CertificateException::class.java) { manager.checkServerTrusted(chain, "RSA", engine) }
        assertThrows(CertificateException::class.java) { manager.checkServerTrusted(chain, "RSA", "cdn.example") }
    }
}

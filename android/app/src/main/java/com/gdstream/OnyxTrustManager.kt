package com.gdstream

import androidx.annotation.Keep
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.Locale
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509ExtendedTrustManager
import javax.net.ssl.X509TrustManager

/** Preserve the TLS peer on each connection, including range redirects to a different host. */
internal class OnyxTrustManager(
    private val delegate: X509TrustManager,
    private val androidCaStore: KeyStore?,
    private val verifyHost: (Array<X509Certificate>, String, String) -> List<X509Certificate>
) : X509ExtendedTrustManager() {
    override fun getAcceptedIssuers(): Array<X509Certificate> = delegate.acceptedIssuers

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) =
        delegate.checkClientTrusted(chain, authType)

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket) {
        if (delegate is X509ExtendedTrustManager) delegate.checkClientTrusted(chain, authType, socket)
        else delegate.checkClientTrusted(chain, authType)
    }

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine) {
        if (delegate is X509ExtendedTrustManager) delegate.checkClientTrusted(chain, authType, engine)
        else delegate.checkClientTrusted(chain, authType)
    }

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
        // Only for callers without a peer. Never retry a rejected contextual check here.
        delegate.checkServerTrusted(chain, authType)
        inspect(chain)
    }

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, socket: Socket) {
        if (delegate is X509ExtendedTrustManager) {
            delegate.checkServerTrusted(chain, authType, socket)
            inspect(chain)
        } else {
            val peer = try {
                (socket as? SSLSocket)?.handshakeSession?.peerHost
            } catch (_: UnsupportedOperationException) { null }
            // hostString avoids a reverse DNS lookup during the handshake.
            val host = peer ?: (socket.remoteSocketAddress as? InetSocketAddress)?.hostString
            checkServerTrusted(chain, authType, host ?: throw CertificateException("Missing TLS socket peer"))
        }
    }

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, engine: SSLEngine) {
        if (delegate is X509ExtendedTrustManager) {
            delegate.checkServerTrusted(chain, authType, engine)
            inspect(chain)
        } else {
            val host = engine.peerHost ?: throw CertificateException("Missing TLS engine peer")
            checkServerTrusted(chain, authType, host)
        }
    }

    // Android's X509TrustManagerExtensions discovers this exact public signature by reflection.
    @Keep
    @Throws(CertificateException::class)
    fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, host: String): List<X509Certificate> {
        if (host.isBlank()) throw CertificateException("Missing TLS hostname")
        val trusted = verifyHost(chain, authType, host)
        inspect(chain)
        return trusted
    }

    private fun inspect(chain: Array<X509Certificate>) {
        if (chain.isEmpty()) throw CertificateException("Empty cert chain")
        for (cert in chain) {
            cert.checkValidity()
            val issuer = cert.issuerDN.name.uppercase(Locale.ROOT)
            if (issuer.contains("HTTP CANARY") || issuer.contains("HTTPCANARY") ||
                issuer.contains("REQABLE") || issuer.contains("PORTSWIGGER") ||
                issuer.contains("BURP") || issuer.contains("CHARLES") ||
                issuer.contains("MITMPROXY") || issuer.contains(" FIDDLER")
            ) throw CertificateException("MITM proxy certificate rejected")

            val alias = try { androidCaStore?.getCertificateAlias(cert) } catch (_: Exception) { null }
            if (alias != null && alias.startsWith("user:", ignoreCase = true))
                throw CertificateException("User-installed MITM CA rejected")
        }
    }
}

package com.gdstream

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import java.security.MessageDigest

@Suppress("DEPRECATION")
internal object SigningIdentity {
    fun flags() = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES
        else PackageManager.GET_SIGNATURES

    fun installed(context: Context): PackageInfo =
        context.packageManager.getPackageInfo(context.packageName, flags())

    private fun digest(signature: Signature): String =
        MessageDigest.getInstance("SHA-256").digest(signature.toByteArray())
            .joinToString("") { "%02x".format(it) }

    internal data class Signers(val current: Set<String>, val lineage: List<String> = emptyList()) {
        fun matches(expected: Set<String>): Boolean = current.isNotEmpty() && current == expected

        fun canReplace(previous: Signers): Boolean {
            if (matches(previous.current)) return true
            // Rotation is only valid for a single signer, in the forward
            // direction of the APK's platform-verified proof of rotation.
            val from = previous.current.singleOrNull() ?: return false
            val to = current.singleOrNull() ?: return false
            return lineage.lastOrNull() == to && from in lineage && to !in previous.lineage
        }
    }

    private fun read(info: PackageInfo): Signers {
        if (Build.VERSION.SDK_INT < 28) return Signers(info.signatures.orEmpty().map(::digest).toSet())
        val signing = info.signingInfo ?: return Signers(emptySet())
        val current = signing.apkContentsSigners.orEmpty().map(::digest).toSet()
        val history = if (signing.hasMultipleSigners()) emptyList()
            else signing.signingCertificateHistory.orEmpty().map(::digest)
        return Signers(current, history)
    }

    private fun trusted(signers: Signers) = signers.matches(setOf(BuildConfig.SIGNER_SHA256))

    fun trusted(info: PackageInfo) = trusted(read(info))

    fun acceptsUpdate(installed: PackageInfo, candidate: PackageInfo): Boolean {
        val previous = read(installed)
        return trusted(previous) && read(candidate).canReplace(previous)
    }
}

package com.gdstream

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal object SessionCipher {
    private const val PROVIDER = "AndroidKeyStore"
    private const val ALIAS = "gdstream.firebase.session.v1"
    private const val PREFIX = "enc:v1:"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
    private const val TRANSFORMATION = "AES/GCM/NoPadding"

    private fun key() = KeyStore.getInstance(PROVIDER).apply { load(null) }
        .getKey(ALIAS, null) as SecretKey?

    private fun generate(): SecretKey {
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
            .apply { init(spec) }.generateKey()
    }

    // Only a new write may replace a permanently unavailable key. A bad
    // authentication tag on read must never cause a key rotation.
    @Synchronized fun encrypt(plaintext: String): String {
        fun writer(secret: SecretKey) = Cipher.getInstance(TRANSFORMATION).apply {
            init(Cipher.ENCRYPT_MODE, secret) // Keystore generates a fresh random IV.
        }
        val cipher = try {
            writer(key() ?: generate())
        } catch (_: KeyPermanentlyInvalidatedException) {
            writer(generate())
        } catch (_: UnrecoverableKeyException) {
            writer(generate())
        }
        val iv = cipher.iv
        check(iv.size == IV_BYTES)
        cipher.updateAAD(PREFIX.toByteArray())
        return PREFIX + Base64.encodeToString(iv + cipher.doFinal(plaintext.toByteArray()), Base64.NO_WRAP)
    }

    @Synchronized fun decrypt(record: String): String {
        require(record.startsWith(PREFIX))
        val bytes = Base64.decode(record.substring(PREFIX.length), Base64.NO_WRAP)
        require(bytes.size > IV_BYTES + TAG_BITS / 8)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, checkNotNull(key()), GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES))
        cipher.updateAAD(PREFIX.toByteArray())
        return String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES), Charsets.UTF_8)
    }
}

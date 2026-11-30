package kz.remiel

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/**
 * The traveller's own API key, encrypted with an AES key that never leaves the Android Keystore.
 * Only the ciphertext is in app storage; backups are disabled in the manifest. Values are never logged.
 */
@CapacitorPlugin(name = "SecretStore")
class SecretStorePlugin : Plugin() {
    private companion object {
        const val PREFS = "remiel-secrets"
        const val ALIAS = "remiel-secrets-v1"
        const val IV_BYTES = 12
        val NAME = Regex("^[a-z0-9._-]{1,64}$")
    }

    private val prefs get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun secretKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private fun name(call: PluginCall): String? {
        val value = call.getString("name")
        if (value == null || !NAME.matches(value)) {
            call.reject("Invalid secret name")
            return null
        }
        return value
    }

    @PluginMethod fun set(call: PluginCall) {
        val name = name(call) ?: return
        val value = call.getString("value")
        if (value.isNullOrEmpty() || value.length > 4096) return call.reject("Invalid secret value")
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, secretKey())
            val sealed = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            prefs.edit().putString(name, Base64.encodeToString(sealed, Base64.NO_WRAP)).apply()
            call.resolve()
        } catch (e: Exception) {
            call.reject("The key could not be stored (${e.javaClass.simpleName})")
        }
    }

    @PluginMethod fun get(call: PluginCall) {
        val name = name(call) ?: return
        val value = prefs.getString(name, null)?.let { stored ->
            runCatching {
                val sealed = Base64.decode(stored, Base64.NO_WRAP)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, sealed, 0, IV_BYTES))
                String(cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES), Charsets.UTF_8)
            }.getOrNull()
        }
        call.resolve(JSObject().put("value", value ?: JSONObject.NULL))
    }

    @PluginMethod fun remove(call: PluginCall) {
        val name = name(call) ?: return
        prefs.edit().remove(name).apply()
        call.resolve()
    }
}

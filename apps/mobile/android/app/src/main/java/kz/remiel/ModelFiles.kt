package kz.remiel

import android.content.Context
import java.io.File
import java.security.MessageDigest
import org.json.JSONObject

internal fun Context.modelsDirectory(): File? = getExternalFilesDir(null)?.let { File(it, "models") }

internal fun ByteArray.hex(): String = joinToString("") { "%02x".format(it) }

// A multi-gigabyte file takes tens of seconds to hash on a phone. The marker records the digest of a
// file that was hashed once; it is honoured only while size and modification time are unchanged.
internal fun marker(file: File): File = File(file.path + ".verified")

internal fun writeMarker(file: File, sha256: String) {
    runCatching { marker(file).writeText("${sha256.lowercase()} ${file.length()} ${file.lastModified()}") }
}

internal fun readMarker(file: File): String? {
    val parts = runCatching { marker(file).readText().trim().split(' ') }.getOrNull() ?: return null
    if (parts.size != 3 || parts[1] != file.length().toString() || parts[2] != file.lastModified().toString()) return null
    return parts[0]
}

internal fun Context.verifyModel(path: String, hash: String, extension: String): File {
    require(hash.matches(Regex("[a-fA-F0-9]{64}"))) { "Expected a SHA-256 hex digest" }
    require(path.isNotBlank() && !File(path).isAbsolute && path.endsWith(".$extension", ignoreCase = true)) {
        "Expected a relative .$extension model path"
    }
    val root = modelsDirectory()?.canonicalFile ?: error("App-specific external files are unavailable")
    val model = File(root, path).canonicalFile
    require(model.toPath().startsWith(root.toPath()) && model.isFile) { "Model file not found in models directory" }
    if (readMarker(model).equals(hash, ignoreCase = true)) return model
    val digest = MessageDigest.getInstance("SHA-256")
    model.inputStream().use { stream ->
        val buffer = ByteArray(1024 * 1024)
        while (true) {
            val count = stream.read(buffer)
            if (count < 0) break
            digest.update(buffer, 0, count)
        }
    }
    require(digest.digest().hex().equals(hash, ignoreCase = true)) { "Model SHA-256 mismatch" }
    writeMarker(model, hash)
    return model
}

internal fun jsonNull(value: Any?): Any = value ?: JSONObject.NULL

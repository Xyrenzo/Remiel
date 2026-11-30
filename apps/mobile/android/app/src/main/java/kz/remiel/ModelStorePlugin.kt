package kz.remiel

import android.app.Activity
import android.app.ActivityManager
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.os.SystemClock
import android.provider.OpenableColumns
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.DataInputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * File side of the on-device language model manager; the state machine is in src/llm/manager.ts.
 * Downloads go through the system DownloadManager: it continues in the background and after a process
 * restart, resumes with HTTP Range after a network loss and can be limited to unmetered networks.
 * Weights are stored under Android/data/kz.remiel/files/models/llm.
 */
@CapacitorPlugin(name = "ModelStore")
class ModelStorePlugin : Plugin() {
    private val worker = Executors.newSingleThreadExecutor()
    /** Hashing and copying gigabytes takes a while; status calls must not queue behind it. */
    private val files = Executors.newSingleThreadExecutor()
    private val importCancelled = AtomicBoolean()

    private val downloads get() = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    private val jobs get() = context.getSharedPreferences("remiel-model-downloads", Context.MODE_PRIVATE)

    @PluginMethod fun deviceInfo(call: PluginCall) = submit(call) {
        val memory = ActivityManager.MemoryInfo()
        (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(memory)
        val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = connectivity.activeNetwork?.let { connectivity.getNetworkCapabilities(it) }
        val root = root()
        call.resolve(JSObject()
            .put("totalRamBytes", memory.totalMem)
            .put("availRamBytes", memory.availMem)
            .put("lowMemory", memory.lowMemory)
            .put("freeStorageBytes", StatFs(root.path).availableBytes)
            .put("online", network?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true)
            .put("unmetered", network?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == true)
            .put("cpuCores", Runtime.getRuntime().availableProcessors())
            .put("abis", JSArray(Build.SUPPORTED_ABIS.toList()))
            .put("sdk", Build.VERSION.SDK_INT))
    }

    /** What is on disk for one model path, plus the state of its download job. */
    @PluginMethod fun inspect(call: PluginCall) = submit(call) {
        val path = relativePath(call)
        val file = File(root(), path)
        val part = File(file.path + PART)
        val result = JSObject()
            .put("bytes", if (file.isFile) file.length() else -1L)
            .put("partBytes", if (part.isFile) part.length() else -1L)
            .put("verifiedSha256", jsonNull(if (file.isFile) readMarker(file) else null))
        call.resolve(result.put("download", downloadState(path)))
    }

    @PluginMethod fun startDownload(call: PluginCall) = submit(call) {
        val path = relativePath(call)
        val url = call.getString("url") ?: error("URL required")
        // Only revision-pinned Hugging Face files: the hash check below then has a fixed meaning.
        require(PINNED_URL.matches(url)) { "Only revision-pinned huggingface.co model files can be downloaded" }
        val file = File(root(), path)
        removeJob(path)
        File(file.path + PART).delete()
        file.parentFile?.mkdirs()
        val request = DownloadManager.Request(Uri.parse(url))
            .setTitle(call.getString("title") ?: file.name)
            .setDestinationInExternalFilesDir(context, null, "models/$path$PART")
            .setAllowedOverMetered(call.getBoolean("allowMetered", false) == true)
            .setAllowedOverRoaming(false)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
        jobs.edit().putLong(path, downloads.enqueue(request)).apply()
        call.resolve()
    }

    @PluginMethod fun cancelDownload(call: PluginCall) = submit(call) {
        val path = relativePath(call)
        removeJob(path)
        File(File(root(), path).path + PART).delete()
        call.resolve()
    }

    /** Hashes the downloaded part; installs it only when size and SHA-256 both match. */
    @PluginMethod fun install(call: PluginCall) = submit(call, files) {
        val path = relativePath(call)
        val sha256 = call.getString("sha256")?.lowercase() ?: error("SHA-256 required")
        require(HEX.matches(sha256)) { "Expected a SHA-256 hex digest" }
        val bytes = call.data.optLong("bytes", -1)
        val file = File(root(), path)
        val part = File(file.path + PART)
        check(part.isFile) { "No downloaded file to verify" }
        val actual = if (part.length() == bytes) digest(part, path) else null
        if (actual != sha256) {
            part.delete()
            removeJob(path)
            call.resolve(JSObject().put("ok", false).put("actualSha256", jsonNull(actual)))
            return@submit
        }
        Files.move(part.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        writeMarker(file, sha256)
        // After the rename, so removing the job cannot delete the installed file.
        removeJob(path)
        call.resolve(JSObject().put("ok", true).put("actualSha256", actual))
    }

    @PluginMethod fun remove(call: PluginCall) = submit(call) {
        val path = relativePath(call)
        removeJob(path)
        val file = File(root(), path)
        File(file.path + PART).delete()
        marker(file).delete()
        check(!file.exists() || file.delete()) { "Could not delete the model file" }
        call.resolve()
    }

    @PluginMethod fun importModel(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        startActivityForResult(call, intent, "importPicked")
    }

    @ActivityCallback
    private fun importPicked(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            call.resolve(JSObject().put("cancelled", true))
            return
        }
        importCancelled.set(false)
        submit(call, files) { copyIn(call, uri) }
    }

    @PluginMethod fun cancelImport(call: PluginCall) {
        importCancelled.set(true)
        call.resolve()
    }

    private fun copyIn(call: PluginCall, uri: Uri) {
        var displayName = "model.gguf"
        var size = -1L
        context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }
                    ?.let { cursor.getString(it) }?.let { displayName = it }
                cursor.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 && !cursor.isNull(it) }
                    ?.let { size = cursor.getLong(it) }
            }
        }
        require(displayName.endsWith(".gguf", ignoreCase = true)) { "Choose a .gguf model file" }
        val stagingPath = "llm/.import$PART"
        val part = File(root(), stagingPath)
        part.parentFile?.mkdirs()
        check(size < 0 || StatFs(root().path).availableBytes > size + STORAGE_MARGIN) { "Not enough free storage" }
        val hash = MessageDigest.getInstance("SHA-256")
        var done = 0L
        var reported = 0L
        try {
            val input = context.contentResolver.openInputStream(uri) ?: error("Cannot open the selected file")
            DataInputStream(input).use { source ->
                part.outputStream().use { target ->
                    val buffer = ByteArray(BUFFER)
                    while (!importCancelled.get()) {
                        val count = if (done == 0L) {
                            source.readFully(buffer, 0, 4)
                            require(String(buffer, 0, 4, Charsets.US_ASCII) == "GGUF") { "Not a GGUF model file" }
                            4
                        } else {
                            source.read(buffer)
                        }
                        if (count < 0) break
                        target.write(buffer, 0, count)
                        hash.update(buffer, 0, count)
                        done += count
                        val now = SystemClock.elapsedRealtime()
                        if (now - reported > 500) {
                            reported = now
                            progress("import", stagingPath, done, size)
                        }
                    }
                }
            }
            if (importCancelled.get()) {
                call.resolve(JSObject().put("cancelled", true))
                return
            }
            // The GGUF header contains magic, version, tensor count and metadata count.
            require(done >= 24) { "The GGUF file is incomplete" }
            val sha256 = hash.digest().hex()
            // Two models with the same display name must never overwrite each other.
            val path = "llm/imported-$sha256.gguf"
            val file = File(root(), path)
            if (file.length() != done || readMarker(file) != sha256) {
                Files.move(part.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
                writeMarker(file, sha256)
            }
            call.resolve(JSObject().put("cancelled", false).put("path", path).put("name", displayName)
                .put("bytes", done).put("sha256", sha256))
        } finally {
            part.delete()
        }
    }

    private fun digest(file: File, path: String): String {
        val hash = MessageDigest.getInstance("SHA-256")
        val total = file.length()
        var done = 0L
        var reported = 0L
        file.inputStream().use { stream ->
            val buffer = ByteArray(BUFFER)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                hash.update(buffer, 0, count)
                done += count
                val now = SystemClock.elapsedRealtime()
                if (now - reported > 500) {
                    reported = now
                    progress("verify", path, done, total)
                }
            }
        }
        return hash.digest().hex()
    }

    private fun progress(phase: String, path: String, done: Long, total: Long) {
        notifyListeners("modelProgress",
            JSObject().put("phase", phase).put("path", path).put("done", done).put("total", total))
    }

    private fun downloadState(path: String): JSObject {
        val state = JSObject()
        val id = jobs.getLong(path, -1)
        if (id < 0) return state.put("status", "none")
        downloads.query(DownloadManager.Query().setFilterById(id)).use { cursor ->
            if (cursor == null || !cursor.moveToFirst()) {
                jobs.edit().remove(path).apply()
                return state.put("status", "none")
            }
            fun long(column: String) = cursor.getLong(cursor.getColumnIndexOrThrow(column))
            val reason = long(DownloadManager.COLUMN_REASON).toInt()
            val status = when (long(DownloadManager.COLUMN_STATUS).toInt()) {
                DownloadManager.STATUS_PENDING -> "pending"
                DownloadManager.STATUS_RUNNING -> "running"
                DownloadManager.STATUS_PAUSED -> "paused"
                DownloadManager.STATUS_SUCCESSFUL -> "successful"
                else -> "failed"
            }
            return state.put("status", status)
                .put("bytes", long(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                .put("total", long(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                .put("reason", reasonName(status, reason))
        }
    }

    private fun reasonName(status: String, reason: Int): Any = when {
        status == "paused" -> when (reason) {
            DownloadManager.PAUSED_QUEUED_FOR_WIFI -> "waiting_wifi"
            DownloadManager.PAUSED_WAITING_FOR_NETWORK -> "waiting_network"
            DownloadManager.PAUSED_WAITING_TO_RETRY -> "waiting_retry"
            else -> "paused"
        }
        status == "failed" -> when (reason) {
            DownloadManager.ERROR_INSUFFICIENT_SPACE -> "no_space"
            DownloadManager.ERROR_CANNOT_RESUME -> "cannot_resume"
            else -> "http_or_io_$reason"
        }
        else -> jsonNull(null)
    }

    private fun removeJob(path: String) {
        val id = jobs.getLong(path, -1)
        if (id >= 0) {
            runCatching { downloads.remove(id) }
            jobs.edit().remove(path).apply()
        }
    }

    private fun root(): File {
        val root = context.modelsDirectory() ?: error("App-specific external files are unavailable")
        root.mkdirs()
        return root
    }

    private fun relativePath(call: PluginCall): String {
        val path = call.getString("path") ?: error("Model path required")
        require(MODEL_PATH.matches(path)) { "Expected llm/<name>.gguf" }
        return path
    }

    private fun submit(call: PluginCall, executor: ExecutorService = worker, action: () -> Unit) {
        executor.execute {
            try { action() }
            catch (e: Exception) { call.reject(e.message ?: "Model operation failed", "MODEL_ERROR", e) }
        }
    }

    override fun handleOnDestroy() {
        importCancelled.set(true)
        worker.shutdown()
        files.shutdown()
    }

    private companion object {
        const val PART = ".part"
        const val BUFFER = 1024 * 1024
        const val STORAGE_MARGIN = 300L * 1024 * 1024
        val HEX = Regex("[a-f0-9]{64}")
        val MODEL_PATH = Regex("llm/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\\.gguf")
        val PINNED_URL = Regex("https://huggingface\\.co/[\\w.-]+/[\\w.-]+/resolve/[a-f0-9]{40}/[\\w./-]+\\.gguf")
    }
}

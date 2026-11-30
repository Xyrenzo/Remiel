package kz.remiel.mobilepoc

import android.os.Build
import android.os.SystemClock
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.llamatik.library.platform.GenStream
import com.llamatik.library.platform.LlamaBridge
import java.io.File
import java.util.concurrent.Executors

/**
 * R4b §4 LlmRuntime over the prebuilt llama.cpp AAR `com.llamatik:library-android` (no NDK build).
 * GGUF is side-loaded: `adb push model.gguf /sdcard/Android/data/kz.remiel.mobilepoc/files/models/`.
 * The library's minSdk is 26 (manifest overrideLibrary keeps app minSdk 24) -> guarded at runtime.
 */
@CapacitorPlugin(name = "LlmRuntime")
class LlmRuntimePlugin : Plugin() {
    private val exec = Executors.newSingleThreadExecutor { r -> Thread(r, "llm") }
    @Volatile private var loadedPath: String? = null

    private fun modelsDir(): File = File(context.getExternalFilesDir(null), "models").apply { mkdirs() }

    @PluginMethod
    fun status(call: PluginCall) {
        val r = JSObject()
        r.put("sdk_int", Build.VERSION.SDK_INT)
        r.put("abis", JSArray(Build.SUPPORTED_ABIS.toList()))
        r.put("models_dir", modelsDir().absolutePath)
        val files = JSArray()
        modelsDir().listFiles { f -> f.name.endsWith(".gguf") }?.forEach { files.put(JSObject().put("path", it.absolutePath).put("bytes", it.length())) }
        r.put("gguf_files", files)
        r.put("loaded", loadedPath ?: org.json.JSONObject.NULL)
        if (Build.VERSION.SDK_INT < 26) { r.put("native_lib", "unsupported: sdk<26"); call.resolve(r); return }
        exec.execute {
            try {
                val t0 = SystemClock.elapsedRealtimeNanos()
                LlamaBridge.getModelPath("probe") // touching the object runs System.loadLibrary("llama_jni")
                r.put("native_lib", "loaded").put("lib_load_ms", (SystemClock.elapsedRealtimeNanos() - t0) / 1e6)
            } catch (t: Throwable) { r.put("native_lib", "${t.javaClass.simpleName}: ${t.message}") }
            call.resolve(r)
        }
    }

    @PluginMethod
    fun load(call: PluginCall) {
        if (Build.VERSION.SDK_INT < 26) return call.reject("llamatik requires API 26+")
        val path = call.getString("path") ?: modelsDir().listFiles { f -> f.name.endsWith(".gguf") }?.minByOrNull { it.length() }?.absolutePath
            ?: return call.reject("no .gguf in ${modelsDir().absolutePath} (adb push one first)")
        val nCtx = call.getInt("nCtx", 2048)!!
        val threads = call.getInt("threads", Math.min(4, Runtime.getRuntime().availableProcessors()))!!
        val maxTokens = call.getInt("maxTokens", 64)!!
        exec.execute {
            try {
                val t0 = SystemClock.elapsedRealtimeNanos()
                val ok = LlamaBridge.initGenerateModel(path)
                val loadMs = (SystemClock.elapsedRealtimeNanos() - t0) / 1e6
                // deterministic-ish decoding for the benchmark (temperature 0 equivalent: topK=1)
                LlamaBridge.updateGenerateParams(0f, maxTokens, 1f, 1, 1.1f, nCtx, threads, true, false, 512, 0)
                if (ok) loadedPath = path
                call.resolve(JSObject().put("ok", ok).put("path", path).put("bytes", File(path).length()).put("load_ms", loadMs)
                    .put("n_ctx", nCtx).put("threads", threads).put("chat_template", LlamaBridge.getModelChatTemplate() ?: ""))
            } catch (t: Throwable) { call.reject("${t.javaClass.simpleName}: ${t.message}") }
        }
    }

    /** Streams deltas; tokens/s is measured over deltas (llama.cpp emits ~1 token piece per delta). */
    @PluginMethod
    fun complete(call: PluginCall) {
        if (loadedPath == null) return call.reject("model not loaded")
        val prompt = call.getString("prompt") ?: return call.reject("prompt required")
        exec.execute {
            val t0 = SystemClock.elapsedRealtimeNanos()
            var first = -1.0; var n = 0; val sb = StringBuilder(); var err: String? = null
            try {
                LlamaBridge.generateStream(prompt, object : GenStream {
                    override fun onDelta(text: String) {
                        if (n == 0) first = (SystemClock.elapsedRealtimeNanos() - t0) / 1e6
                        n++; sb.append(text)
                        if (n % 8 == 0) notifyListeners("llmToken", JSObject().put("n", n).put("text", sb.toString()))
                    }
                    override fun onComplete() {}
                    override fun onError(message: String) { err = message }
                })
            } catch (t: Throwable) { err = "${t.javaClass.simpleName}: ${t.message}" }
            val total = (SystemClock.elapsedRealtimeNanos() - t0) / 1e6
            val genMs = if (first >= 0) total - first else total
            val r = JSObject().put("text", sb.toString()).put("deltas", n).put("ttft_ms", first).put("total_ms", total)
                .put("decode_tokens_per_s", if (n > 1 && genMs > 0) (n - 1) / (genMs / 1000.0) else 0.0)
            if (err != null) r.put("error", err)
            call.resolve(r)
        }
    }

    @PluginMethod
    fun abort(call: PluginCall) { try { LlamaBridge.nativeCancelGenerate() } catch (_: Throwable) {}; call.resolve() }

    @PluginMethod
    fun unload(call: PluginCall) { exec.execute { try { LlamaBridge.shutdown() } catch (_: Throwable) {}; loadedPath = null; call.resolve() } }
}

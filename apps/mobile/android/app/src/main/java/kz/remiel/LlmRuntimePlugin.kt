package kz.remiel

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.util.Log
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.llamatik.library.platform.GenStream
import com.llamatik.library.platform.LlamaBridge
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

private const val MAX_BATCH = 512
private const val TAG = "RemielLlm"

@CapacitorPlugin(name = "LlmRuntime")
class LlmRuntimePlugin : Plugin() {
    private val worker = Executors.newSingleThreadExecutor()
    private val generating = AtomicBoolean()
    private val aborted = AtomicBoolean()
    @Volatile private var loaded: String? = null
    private var contextTokens = 2048
    private var modelThreads = 2
    private var modelBatch = MAX_BATCH

    @PluginMethod fun status(call: PluginCall) {
        worker.execute {
            val error = try { LlamaBridge.getModelPath("native-library-probe"); null }
                catch (_: LinkageError) { "llama.cpp native library unavailable" }
                catch (_: Exception) { "llama.cpp runtime unavailable" }
            val memory = ActivityManager.MemoryInfo()
            (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(memory)
            call.resolve(JSObject()
                .put("available", error == null)
                .put("totalRamBytes", memory.totalMem)
                .put("availRamBytes", memory.availMem)
                .put("contextTokens", if (loaded == null) 0 else contextTokens)
                // llamatik 1.10.1 exposes no GBNF grammar, so the constrained TS adapter stays disabled.
                .put("supportsGrammar", false)
                .put("abis", JSArray(Build.SUPPORTED_ABIS.toList()))
                .put("modelsDir", jsonNull(context.modelsDirectory()?.path))
                .put("loaded", jsonNull(loaded))
                .put("error", jsonNull(error)))
        }
    }

    @PluginMethod fun load(call: PluginCall) = submit(call) {
        val started = SystemClock.elapsedRealtime()
        val path = call.getString("path") ?: error("Model path required")
        val hash = call.getString("sha256") ?: error("Model SHA-256 required")
        val model = context.verifyModel(path, hash, "gguf")
        val nCtx = call.getInt("nCtx", 2048)!!.coerceIn(512, 4096)
        val threads = call.getInt("threads", 2)!!.coerceIn(1, 4)
        // The compute buffer grows with the batch (about 1 MiB per token for a large vocabulary), so a
        // phone with little free memory loads with a small one.
        val batch = call.getInt("nBatch", MAX_BATCH)!!.coerceIn(32, MAX_BATCH)
        closeModel()
        // llamatik reads the context size and thread count when it creates the context, so the
        // parameters have to be set before the model is loaded.
        LlamaBridge.updateGenerateParams(0f, 256, 1f, 1, 1f, nCtx, threads, true, false, batch, 0)
        check(LlamaBridge.initGenerateModel(model.path)) { "llama.cpp could not load the model" }
        loaded = path
        contextTokens = nCtx
        modelThreads = threads
        modelBatch = batch
        val elapsed = SystemClock.elapsedRealtime() - started
        Log.i(TAG, "loaded ${model.name} nCtx=$nCtx threads=$threads batch=$batch in $elapsed ms")
        call.resolve(JSObject().put("path", path).put("bytes", model.length()).put("load_ms", elapsed))
    }

    @PluginMethod fun complete(call: PluginCall) {
        if (!generating.compareAndSet(false, true)) {
            call.reject("A llama.cpp generation is already running", "LLM_BUSY")
            return
        }
        aborted.set(false)
        worker.execute {
            try { generate(call) }
            catch (_: LinkageError) { call.reject("llama.cpp native library unavailable", "UNAVAILABLE") }
            catch (e: Exception) { call.reject(e.message ?: "llama.cpp operation failed", "LLM_ERROR", e) }
            finally { generating.set(false) }
        }
    }

    private fun generate(call: PluginCall) {
        check(loaded != null) { "GGUF model is not loaded" }
        val prompt = call.getString("prompt") ?: error("Prompt required")
        val maxTokens = call.getInt("maxTokens") ?: error("maxTokens required")
        require(maxTokens in 1..1024 && maxTokens < contextTokens) { "Invalid output token limit" }
        // Defaults are greedy decoding, which the ai-runtime adapter relies on; free chat passes sampling.
        val temperature = call.data.optDouble("temperature", 0.0).toFloat().coerceIn(0f, 1.5f)
        val topK = call.data.optInt("topK", 1).coerceIn(1, 100)
        val topP = call.data.optDouble("topP", 1.0).toFloat().coerceIn(0.05f, 1f)
        val repeatPenalty = call.data.optDouble("repeatPenalty", 1.0).toFloat().coerceIn(1f, 1.5f)
        val requestId = call.getString("requestId") ?: ""
        val stopArray = call.getArray("stop", JSArray())!!
        val stops = (0 until stopArray.length()).map { stopArray.getString(it) }.filter { it.isNotEmpty() }
        val longest = stops.maxOfOrNull { it.length } ?: 1
        val output = StringBuilder()
        var published = 0
        var stopAt: Int? = null
        var deltas = 0
        var first: Double? = null
        var error: String? = null
        val started = SystemClock.elapsedRealtimeNanos()
        fun elapsed() = (SystemClock.elapsedRealtimeNanos() - started) / 1e6
        fun publish(end: Int) {
            if (end > published) {
                notifyListeners("llmToken", JSObject().put("n", deltas).put("requestId", requestId)
                    .put("text", output.substring(published, end)))
                published = end
            }
        }
        // Only delay a suffix that might be the beginning of a stop marker.
        fun safeEnd(): Int {
            val suffix = stops.maxOfOrNull { stop ->
                (minOf(stop.length - 1, output.length) downTo 1)
                    .firstOrNull { size -> output.regionMatches(output.length - size, stop, 0, size) } ?: 0
            } ?: 0
            return output.length - suffix
        }

        try {
            LlamaBridge.updateGenerateParams(
                temperature, maxTokens, topP, topK, repeatPenalty, contextTokens, modelThreads, true, false, modelBatch, 0)
            LlamaBridge.generateStream(prompt, object : GenStream {
                override fun onDelta(text: String) {
                    // The native side clears its cancel flag when a stream starts, so an early stop
                    // request has to be repeated here.
                    if (aborted.get()) { LlamaBridge.nativeCancelGenerate(); return }
                    if (stopAt != null) return
                    if (first == null) first = elapsed()
                    deltas++
                    val previousLength = output.length
                    output.append(text)
                    val from = (previousLength - longest + 1).coerceAtLeast(0)
                    stopAt = stops.map { output.indexOf(it, from) }.filter { it >= 0 }.minOrNull()
                    val end = stopAt
                    publish(end ?: safeEnd())
                    if (end != null) LlamaBridge.nativeCancelGenerate()
                }
                override fun onComplete() {}
                override fun onError(message: String) { error = message }
            })
        } catch (e: Exception) {
            if (!aborted.get()) throw e
        }
        val total = elapsed()
        if (!aborted.get() && stopAt == null) error?.let { throw IllegalStateException(it) }
        val end = stopAt ?: if (aborted.get()) published else output.length
        if (!aborted.get()) publish(end)
        val decode = first?.let { total - it } ?: 0.0
        val speed = if (deltas > 1 && decode > 0) (deltas - 1) * 1_000.0 / decode else 0.0
        // Timings only: neither the prompt nor the answer is written to the log.
        Log.i(TAG, "generated deltas=$deltas ttft_ms=${first?.toLong()} total_ms=${total.toLong()} tok_s=${"%.2f".format(java.util.Locale.US, speed)}")
        call.resolve(JSObject()
            .put("text", output.substring(0, end))
            .put("deltas", deltas)
            .put("ttft_ms", jsonNull(first))
            .put("total_ms", total)
            .put("decode_tokens_per_s", speed)
            .put("aborted", aborted.get()))
    }

    @PluginMethod fun abort(call: PluginCall) { cancel(); call.resolve() }
    @PluginMethod fun unload(call: PluginCall) = submit(call) { closeModel(); call.resolve() }

    private fun cancel() {
        if (generating.get()) {
            aborted.set(true)
            runCatching { LlamaBridge.nativeCancelGenerate() }
        }
    }

    private fun closeModel() {
        if (loaded != null) {
            loaded = null
            LlamaBridge.shutdown()
        }
    }

    private fun submit(call: PluginCall, action: () -> Unit) {
        worker.execute {
            try { action() }
            catch (_: LinkageError) { call.reject("llama.cpp native library unavailable", "UNAVAILABLE") }
            catch (e: Exception) { call.reject(e.message ?: "llama.cpp operation failed", "LLM_ERROR", e) }
        }
    }

    /** A loaded model is gigabytes of memory: it is released as soon as the app leaves the screen. */
    override fun handleOnStop() {
        cancel()
        worker.execute {
            if (loaded != null) {
                closeModel()
                notifyListeners("llmUnloaded", JSObject().put("reason", "background"))
            }
        }
    }

    override fun handleOnDestroy() {
        cancel()
        worker.execute { closeModel() }
        worker.shutdown()
    }
}

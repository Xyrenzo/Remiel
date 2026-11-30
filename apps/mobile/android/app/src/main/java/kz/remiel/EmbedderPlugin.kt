package kz.remiel

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.os.SystemClock
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.nio.LongBuffer
import java.util.concurrent.Executors
import kotlin.math.sqrt

@CapacitorPlugin(name = "Embedder")
class EmbedderPlugin : Plugin() {
    private val worker = Executors.newSingleThreadExecutor()
    private var session: OrtSession? = null

    @PluginMethod fun load(call: PluginCall) = submit(call) {
        val started = SystemClock.elapsedRealtime()
        val path = call.getString("path") ?: error("Model path required")
        val hash = call.getString("sha256") ?: error("Model SHA-256 required")
        val model = context.verifyModel(path, hash, "onnx")
        val threads = call.getInt("threads", 2)!!.coerceIn(1, 4)
        val replacement = OrtSession.SessionOptions().use {
            it.setIntraOpNumThreads(threads)
            it.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
            OrtEnvironment.getEnvironment().createSession(model.path, it)
        }
        session?.close()
        session = replacement
        call.resolve(JSObject().put("path", path).put("bytes", model.length()).put("load_ms", SystemClock.elapsedRealtime() - started))
    }

    @PluginMethod fun run(call: PluginCall) = submit(call) {
        val session = session ?: error("Embedding model is not loaded")
        val input = call.getArray("inputIds") ?: error("Missing inputIds")
        val attention = call.getArray("attentionMask") ?: error("Missing attentionMask")
        val n = input.length()
        require(n in 1..512 && attention.length() == n) { "Expected equally sized e5 token and mask arrays of at most 512 entries" }
        val ids = LongArray(n) { input.getLong(it).also { id -> require(id >= 0) { "Invalid token ID" } } }
        val mask = LongArray(n) { attention.getLong(it).also { bit -> require(bit in 0L..1L) { "Invalid attention mask" } } }
        val count = mask.sum()
        require(count > 0) { "Attention mask is empty" }

        val start = SystemClock.elapsedRealtimeNanos()
        val env = OrtEnvironment.getEnvironment()
        val shape = longArrayOf(1, n.toLong())
        val feeds = HashMap<String, OnnxTensor>()
        try {
            for (name in session.inputNames) {
                val values = when (name) {
                    "input_ids" -> ids
                    "attention_mask" -> mask
                    "token_type_ids" -> LongArray(n)
                    else -> error("Unsupported embedding model input: $name")
                }
                feeds[name] = OnnxTensor.createTensor(env, LongBuffer.wrap(values), shape)
            }
            session.run(feeds).use { result ->
                val output = result.get("last_hidden_state").orElseGet { result.get(0) }
                @Suppress("UNCHECKED_CAST")
                val hidden = (output.value as Array<Array<FloatArray>>).single()
                require(hidden.size == n) { "Unexpected embedding output shape" }
                val pooled = DoubleArray(hidden[0].size)
                for (i in mask.indices) if (mask[i] == 1L) {
                    for (d in pooled.indices) pooled[d] += hidden[i][d].toDouble()
                }
                for (d in pooled.indices) pooled[d] /= count.toDouble()
                val norm = sqrt(pooled.sumOf { it * it })
                require(norm.isFinite() && norm > 0.0) { "Invalid embedding norm" }
                call.resolve(JSObject()
                    .put("ms", (SystemClock.elapsedRealtimeNanos() - start) / 1e6)
                    .put("dim", pooled.size)
                    .put("embedding", JSArray(pooled.map { it / norm })))
            }
        } finally {
            feeds.values.forEach(OnnxTensor::close)
        }
    }

    /** Tokenizer files delivered next to the model (adb push); verified like the weights. */
    @PluginMethod fun readText(call: PluginCall) = submit(call) {
        val path = call.getString("path") ?: error("File path required")
        val hash = call.getString("sha256") ?: error("File SHA-256 required")
        val file = context.verifyModel(path, hash, "json")
        require(file.length() <= 32L * 1024 * 1024) { "Tokenizer file is too large" }
        call.resolve(JSObject().put("text", file.readText(Charsets.UTF_8)))
    }

    @PluginMethod fun release(call: PluginCall) = submit(call) { closeSession(); call.resolve() }

    private fun closeSession() {
        val old = session
        session = null
        old?.close()
    }

    private fun submit(call: PluginCall, action: () -> Unit) {
        worker.execute {
            try { action() }
            catch (e: LinkageError) { call.reject("ONNX Runtime unavailable", "UNAVAILABLE") }
            catch (e: Exception) { call.reject(e.message ?: "Embedding operation failed", "EMBEDDER_ERROR", e) }
        }
    }

    override fun handleOnDestroy() {
        worker.execute { closeSession() }
        worker.shutdown()
    }
}

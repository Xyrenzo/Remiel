package kz.remiel.mobilepoc

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.nio.LongBuffer
import java.util.concurrent.Executors
import kotlin.math.sqrt

/**
 * PoC local plugin (R4b "Embedder"): onnxruntime-android forward pass on the SAME e5-small q8 .onnx that
 * transformers.js uses. Tokenisation stays in TS (JS tokenizer) and ids come over the bridge;
 * mean pooling + L2 norm here (identical math to transformers.js `pooling: "mean", normalize: true`).
 * The asset is copied once to filesDir so ORT can mmap a real file instead of a 118 MB heap byte[].
 */
@CapacitorPlugin(name = "OrtEmbed")
class OrtEmbedPlugin : Plugin() {
    private val exec = Executors.newSingleThreadExecutor()
    private var env: OrtEnvironment? = null
    private var session: OrtSession? = null

    @PluginMethod
    fun load(call: PluginCall) {
        val assetPath = call.getString("assetPath") ?: return call.reject("assetPath required")
        val threads = call.getInt("threads", 4)!!
        exec.execute {
            try {
                val t0 = System.nanoTime()
                val dst = File(context.filesDir, "ort/" + assetPath.substringAfterLast('/'))
                var copyMs = 0L
                val assetLen = context.assets.openFd(assetPath).use { it.length } // works because .onnx is noCompress
                if (!dst.exists() || dst.length() != assetLen) {
                    val c0 = System.nanoTime()
                    dst.parentFile?.mkdirs()
                    context.assets.open(assetPath).use { i -> dst.outputStream().use { o -> i.copyTo(o, 1 shl 20) } }
                    copyMs = (System.nanoTime() - c0) / 1_000_000
                }
                val e = OrtEnvironment.getEnvironment()
                val opts = OrtSession.SessionOptions().apply {
                    setIntraOpNumThreads(threads)
                    setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
                }
                session?.close()
                val s = e.createSession(dst.absolutePath, opts)
                env = e; session = s
                val r = JSObject()
                r.put("load_ms", (System.nanoTime() - t0) / 1_000_000)
                r.put("copy_ms", copyMs)
                r.put("ort_version", OrtEnvironment.getEnvironment().version)
                r.put("inputs", JSArray(s.inputNames.toList()))
                r.put("outputs", JSArray(s.outputNames.toList()))
                r.put("model_bytes", dst.length())
                r.put("threads", threads)
                call.resolve(r)
            } catch (t: Throwable) {
                call.reject("${t.javaClass.simpleName}: ${t.message}")
            }
        }
    }

    @PluginMethod
    fun embed(call: PluginCall) {
        val s = session ?: return call.reject("not loaded")
        val e = env!!
        val idsArr = call.getArray("inputIds") ?: return call.reject("inputIds required")
        val maskArr = call.getArray("attentionMask") ?: return call.reject("attentionMask required")
        exec.execute {
            try {
                val n = idsArr.length()
                val ids = LongArray(n) { idsArr.getLong(it) }
                val mask = LongArray(n) { maskArr.getLong(it) }
                val shape = longArrayOf(1, n.toLong())
                val t0 = System.nanoTime()
                val feeds = HashMap<String, OnnxTensor>()
                for (name in s.inputNames) {
                    feeds[name] = when (name) {
                        "input_ids" -> OnnxTensor.createTensor(e, LongBuffer.wrap(ids), shape)
                        "attention_mask" -> OnnxTensor.createTensor(e, LongBuffer.wrap(mask), shape)
                        else -> OnnxTensor.createTensor(e, LongBuffer.wrap(LongArray(n)), shape) // token_type_ids = 0
                    }
                }
                s.run(feeds).use { res ->
                    @Suppress("UNCHECKED_CAST")
                    val h = (res.get(0).value as Array<Array<FloatArray>>)[0] // [n][dim] last_hidden_state
                    val dim = h[0].size
                    val pooled = FloatArray(dim)
                    var cnt = 0f
                    for (i in 0 until n) if (mask[i] != 0L) { cnt += 1f; for (d in 0 until dim) pooled[d] += h[i][d] }
                    var norm = 0.0
                    for (d in 0 until dim) { pooled[d] /= cnt; norm += pooled[d] * pooled[d] }
                    val inv = (1.0 / sqrt(norm)).toFloat()
                    val emb = JSArray()
                    for (d in 0 until dim) emb.put((pooled[d] * inv).toDouble())
                    feeds.values.forEach { it.close() }
                    val r = JSObject()
                    r.put("ms", (System.nanoTime() - t0) / 1_000_000.0)
                    r.put("dim", dim)
                    r.put("embedding", emb)
                    call.resolve(r)
                }
            } catch (t: Throwable) {
                call.reject("${t.javaClass.simpleName}: ${t.message}")
            }
        }
    }

    @PluginMethod
    fun release(call: PluginCall) {
        exec.execute { session?.close(); session = null; call.resolve() }
    }
}

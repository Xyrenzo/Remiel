package kz.remiel

import android.os.SystemClock
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import org.json.JSONObject

/** Plain transport to the local PSP simulator. The wire format comes from the shared TypeScript codec. */
internal object PspHttpSender {
    private const val LIMIT = 512 * 1024

    /** Notifications go only to the simulator: loopback or private LAN addresses. */
    fun endpoint(value: String): URI {
        val uri = URI(value.trim().trimEnd('/'))
        val host = uri.host?.lowercase() ?: throw IllegalArgumentException("Simulator address required")
        val ipv4 = host.split('.').mapNotNull(String::toIntOrNull)
        val local = host in listOf("localhost", "[::1]") || ipv4.size == 4 && ipv4.all { it in 0..255 } &&
            (ipv4[0] == 10 || ipv4[0] == 127 || (ipv4[0] == 172 && ipv4[1] in 16..31) || (ipv4[0] == 192 && ipv4[1] == 168))
        require(local && uri.scheme in listOf("http", "https") && uri.userInfo == null && uri.query == null && uri.fragment == null) {
            "Use the loopback or private LAN address of the PSP simulator"
        }
        return uri
    }

    /** `http` is `{method, path, headers, body?}`; returns `{status, body}`. */
    @Throws(IOException::class)
    fun execute(base: String, http: JSONObject): JSONObject {
        val url = URI(endpoint(base).toString() + http.getString("path")).toURL()
        val conn = url.openConnection(java.net.Proxy.NO_PROXY) as HttpURLConnection
        try {
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 5_000
            conn.readTimeout = 8_000
            conn.requestMethod = http.getString("method")
            val headers = http.getJSONObject("headers")
            headers.keys().forEach { conn.setRequestProperty(it, headers.getString(it)) }
            http.optJSONObject("body")?.let { body ->
                val bytes = body.toString().toByteArray(Charsets.UTF_8)
                require(bytes.size <= LIMIT) { "Simulator request too large" }
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { reader ->
                val buffer = CharArray(4096)
                val output = StringBuilder()
                while (true) {
                    val count = reader.read(buffer)
                    if (count < 0) break
                    if (output.length + count > LIMIT) throw IOException("Simulator response too large")
                    output.append(buffer, 0, count)
                }
                output.toString()
            }.orEmpty()
            val body: Any = runCatching { JSONObject(text) }.getOrNull() ?: JSONObject.NULL
            return JSONObject().put("status", status).put("body", body)
        } finally { conn.disconnect() }
    }

    fun failure(effect: JSONObject, code: String, retryable: Boolean): JSONObject = JSONObject()
        .put("request_id", effect.getLong("request_id")).put("trip_id", effect.getString("trip_id"))
        .put("kind", "failed").put("code", code).put("retryable", retryable)

    data class Flush(val result: JSONObject, val retryable: Boolean)

    /** Sends one batch of stored pings outside the agent loop (WorkManager backstop and the Outbox plugin). */
    fun flush(runtime: AgentRuntime, store: TripStore, base: String, id: String, token: String, maxBatch: Int): Flush {
        val started = SystemClock.elapsedRealtime()
        fun result(sent: Int, http: Int?, error: String?) = JSONObject().put("sent", sent)
            .put("acked_up_to", store.acked(id)).put("http", jsonNull(http))
            .put("rtt_ms", SystemClock.elapsedRealtime() - started).put("error", jsonNull(error))
        return try {
            require(token.isNotBlank()) { "Trip bearer token required" }
            val request = JSONObject().put("kind", "pings").put("after_seq", 0)
                .put("up_to_seq", 9_007_199_254_740_991L).put("max_batch", maxBatch.coerceIn(1, 100))
            val items = store.read(id, request)
            if (items.length() == 0) return Flush(result(0, null, null), false)
            val effect = JSONObject().put("kind", "http.send").put("request_id", 1).put("trip_id", id)
                .put("token", token).put("request", request)
            val prepared = runtime.prepare(effect, items.toString())
            val response = execute(base, prepared.getJSONObject("http"))
            val decoded = runtime.decode(effect, prepared, response)
            val status = response.getInt("status")
            if (decoded.getString("kind") == "pings_acked") {
                val seqs = decoded.getJSONArray("acked_seqs")
                store.ackPings(id, (0 until seqs.length()).map(seqs::getLong), decoded.getLong("acked_up_to"))
                Flush(result(seqs.length(), status, null), false)
            } else {
                Flush(result(0, status, decoded.optString("code", "invalid_server_ack")), decoded.optBoolean("retryable"))
            }
        } catch (_: IOException) {
            Flush(result(0, null, "transport"), true)
        } catch (e: Exception) {
            Flush(result(0, null, e.message ?: "flush_failed"), false)
        }
    }
}

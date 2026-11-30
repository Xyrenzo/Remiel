package kz.remiel

import android.content.Context
import com.dokar.quickjs.QuickJs
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONObject

/**
 * Hosts the shared TypeScript PSP agent bundle in QuickJS. Every function takes and returns JSON text.
 * Use one instance from one thread.
 */
internal class AgentRuntime private constructor(private val js: QuickJs, val quickjsParity: Boolean) : AutoCloseable {
    companion object {
        fun create(context: Context): AgentRuntime {
            fun asset(name: String) = context.assets.open("agent/$name").bufferedReader(Charsets.UTF_8).use { it.readText() }
            val source = asset("agent.js")
            val manifest = JSONObject(asset("manifest.json"))
            val js = QuickJs.create(Dispatchers.Default)
            try {
                js.memoryLimit = 64L * 1024 * 1024
                runBlocking { js.evaluate<String>("$source\n;globalThis.RemielAgent = RemielAgent; 'loaded'", "agent.js") }
                val output = runBlocking { js.evaluate<String>("RemielAgent.parity()", "parity.js") }
                val digest = MessageDigest.getInstance("SHA-256").digest(output.toByteArray(Charsets.UTF_8))
                    .joinToString("") { "%02x".format(it) }
                return AgentRuntime(js, digest == manifest.getString("paritySha256"))
            } catch (e: Throwable) {
                js.close()
                throw e
            }
        }
    }

    private fun call(function: String, vararg args: String): String = runBlocking {
        val encoded = args.joinToString(",") { JSONObject.quote(it) }
        js.evaluate<String>("RemielAgent.$function($encoded)", "call.js")
    }

    fun initialState(): JSONObject = JSONObject(call("init"))

    /** Returns `{state, effects}`. */
    fun step(state: JSONObject, input: JSONObject, now: JSONObject) =
        JSONObject(call("step", state.toString(), input.toString(), now.toString()))

    /** Returns `{http: {method, path, headers, body?}, sent_seqs, command?}`. */
    fun prepare(effect: JSONObject, items: String) = JSONObject(call("prepare", effect.toString(), items))

    fun decode(effect: JSONObject, prepared: JSONObject, response: JSONObject) =
        JSONObject(call("decode", effect.toString(), prepared.toString(), response.toString()))

    override fun close() = js.close()
}

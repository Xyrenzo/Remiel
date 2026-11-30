package kz.remiel

import android.content.Context
import org.json.JSONObject

/**
 * Polls a bonded ELM327 for the trip summary. Read-only: ObdTransport rejects every command
 * outside the allow-list (modes 01, 09 and init AT commands).
 */
internal class ObdSource(
    private val context: Context,
    private val config: JSONObject,
    private val onSummary: (JSONObject) -> Unit,
    private val onStatus: (String) -> Unit,
) : AutoCloseable {
    private val transport = ObdTransport(context)
    @Volatile private var running = true
    private val worker = Thread({ loop() }, "remiel-obd")

    fun start() = worker.start()

    private fun command(text: String, timeoutMs: Long = 4_000): String {
        transport.write("$text\r")
        return transport.readUntil(">", timeoutMs)
    }

    private fun loop() {
        while (running) {
            try {
                onStatus("connecting")
                transport.open(config)
                command("ATZ", 8_000)
                listOf("ATE0", "ATL0", "ATS0", "ATH0", "ATSP0").forEach { command(it) }
                onStatus("connected")
                while (running) {
                    val summary = JSONObject()
                    pid(command("010D", 10_000), "0D")?.let { summary.put("speed_kmh", it) }
                    pid(command("012F"), "2F")?.let { summary.put("fuel_pct", Math.round(it * 100.0 / 255.0)) }
                    pid(command("0105"), "05")?.let { summary.put("coolant_c", it - 40) }
                    Regex("([0-9]{1,2}\\.[0-9])V").find(command("ATRV"))?.let {
                        summary.put("supply_v", it.groupValues[1].toDouble())
                    }
                    if (summary.length() > 0) onSummary(summary)
                    Thread.sleep(10_000)
                }
            } catch (_: InterruptedException) {
                break
            } catch (e: Exception) {
                onStatus("unavailable: ${e.javaClass.simpleName}")
            }
            runCatching { transport.close() }
            if (running) runCatching { Thread.sleep(15_000) }
        }
    }

    /** First data byte of a mode 01 reply (headers and spaces off); null for NO DATA and errors. */
    private fun pid(reply: String, pid: String): Int? =
        reply.split('\r', '\n').map { it.replace(" ", "") }
            .firstOrNull { it.startsWith("41$pid") && it.length >= 6 }
            ?.substring(4, 6)?.toIntOrNull(16)

    override fun close() {
        running = false
        worker.interrupt()
        runCatching { transport.close() }
    }
}

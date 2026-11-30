package kz.remiel

import android.content.Context
import android.location.Location
import android.os.SystemClock
import java.io.File
import org.json.JSONObject

/**
 * Signal readings with their GPS position, kept in a file on the phone (@remiel/coverage sample format).
 * The trip service writes them on its GNSS fixes while the traveller has switched recording on; the app
 * adds its own while it is open. Nothing here leaves the device.
 */
internal object SignalLog {
    private const val PREFS = "remiel-signal"
    private const val FILE = "signal-log.jsonl"
    private const val INTERVAL_MS = 15_000L
    private const val MAX_BYTES = 3L * 1024 * 1024

    private var lastWrite = 0L
    private var lastKey = ""

    fun enabled(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("enabled", false)

    fun setEnabled(context: Context, value: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("enabled", value).apply()
    }

    /** Called on every service fix; writes at most one sample per interval, or sooner when the network changes. */
    @Synchronized
    fun record(context: Context, sampler: NetworkSampler, location: Location) {
        if (!enabled(context) || !location.hasAccuracy()) return
        val now = SystemClock.elapsedRealtime()
        val reading = sampler.coverageReading() ?: return
        val key = reading.optString("networkType")
        if (key == lastKey && now - lastWrite < INTERVAL_MS) return
        lastKey = key
        lastWrite = now
        val sample = JSONObject()
            .put("at", location.time)
            .put("lat", location.latitude)
            .put("lon", location.longitude)
            .put("accuracyM", location.accuracy.toDouble())
            .put("signalLevel", reading.opt("signalLevel") ?: JSONObject.NULL)
            .put("networkType", key)
            .put("operator", reading.opt("operator") ?: JSONObject.NULL)
        runCatching {
            val file = File(context.filesDir, FILE)
            if (file.length() > MAX_BYTES) {
                val lines = file.readLines()
                file.writeText(lines.drop(lines.size / 2).joinToString("\n", postfix = "\n"))
            }
            file.appendText("$sample\n")
        }
    }

    @Synchronized
    fun read(context: Context): String {
        val file = File(context.filesDir, FILE)
        return if (file.exists()) file.readText() else ""
    }

    @Synchronized
    fun clear(context: Context) {
        File(context.filesDir, FILE).delete()
        lastKey = ""
    }
}

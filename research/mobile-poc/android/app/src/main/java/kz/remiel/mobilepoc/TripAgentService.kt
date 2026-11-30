package kz.remiel.mobilepoc

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.database.DatabaseUtils
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import android.telephony.CellInfo
import android.telephony.CellSignalStrengthLte
import android.telephony.CellSignalStrengthNr
import android.telephony.TelephonyManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.dokar.quickjs.QuickJs
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * R4b gate smoke test (variant A(ii)): foreground service (type=location) that hosts QuickJS (quickjs-kt)
 * and steps the SAME pure-TS PSP bundle (`public/agent/core.iife.js`, built from research/r4b-quickjs-parity/core/psp.ts)
 * on GNSS + network samples. Kotlin here = I/O + effect interpreter only (enqueue -> SQLite outbox,
 * schedule_sample -> timer, notify -> NotificationManager, flush -> marked, no server in the PoC).
 * State is persisted after every step (tmp + fsync + rename); START_STICKY restart -> state restored from file.
 */
class TripAgentService : Service() {
    companion object {
        const val ACTION_START = "kz.remiel.mobilepoc.agent.START"
        const val ACTION_STOP = "kz.remiel.mobilepoc.agent.STOP"
        const val BUNDLE_ASSET = "public/agent/core.iife.js"
        const val EXPECTED_PARITY_SHA16 = "d4c7862e495fc61c" // R4b: Node V8 == QuickJS (WASM) on the desktop
        const val PARITY_CALL = "JSON.stringify({ sim: SafeTripCore.simulate(80), reach: SafeTripCore.reach(20000, 100000, 42, 3000) })"
        private const val CH_FGS = "trip-agent"
        private const val CH_ALERT = "trip-agent-alerts"
        private const val NOTIF_ID = 7101

        @Volatile var listener: ((JSONObject) -> Unit)? = null
        @Volatile var running = false

        fun dir(ctx: Context) = File(ctx.filesDir, "agent").apply { mkdirs() }
        fun statusFile(ctx: Context) = File(dir(ctx), "status.json")
        fun stateFile(ctx: Context) = File(dir(ctx), "state.json")
        fun sha16(s: String): String =
            MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }.substring(0, 16)
        fun readBundle(ctx: Context): String = ctx.assets.open(BUNDLE_ASSET).use { it.readBytes().toString(Charsets.UTF_8) }

        fun writeAtomic(f: File, text: String) {
            val tmp = File(f.parentFile, f.name + ".tmp")
            FileOutputStream(tmp).use { it.write(text.toByteArray(Charsets.UTF_8)); it.fd.sync() }
            if (!tmp.renameTo(f)) { f.delete(); tmp.renameTo(f) }
        }
    }

    private val jsExec = Executors.newSingleThreadExecutor { r -> Thread(r, "agent-quickjs") }
    private val scope = CoroutineScope(SupervisorJob() + jsExec.asCoroutineDispatcher())
    private val main = Handler(Looper.getMainLooper())
    private var qjs: QuickJs? = null
    private var stateJson = ""
    private var outbox: Outbox? = null
    private var wake: PowerManager.WakeLock? = null
    private var lm: LocationManager? = null
    private var lastFix: Location? = null
    @Volatile private var nextDueWall = 0L
    @Volatile private var stepping = false
    private var demo = true
    private val st = JSONObject() // live status (also persisted to status.json)
    private val pm by lazy { getSystemService(Context.POWER_SERVICE) as PowerManager }
    private val stepRunnable = Runnable { maybeStep("timer") }

    private val gnssListener = object : LocationListener {
        override fun onLocationChanged(loc: Location) {
            lastFix = loc
            inc("gnss_fixes"); if (!pm.isInteractive) inc("gnss_fixes_screen_off")
            st.put("last_fix", JSONObject().put("t", loc.time).put("lat", loc.latitude).put("lon", loc.longitude)
                .put("acc_m", loc.accuracy.toDouble()).put("speed_mps", loc.speed.toDouble()).put("provider", loc.provider))
            maybeStep("gnss") // ticks are driven by GNSS callbacks as well as the timer (R4b §3)
        }
        @Deprecated("API<29") override fun onStatusChanged(p: String?, s: Int, e: android.os.Bundle?) {}
        override fun onProviderEnabled(p: String) {}
        override fun onProviderDisabled(p: String) { st.put("gnss_provider_disabled_at", System.currentTimeMillis()) }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { shutdown("stop_command"); stopSelf(); return START_NOT_STICKY }
        if (!goForeground()) { stopSelf(); return START_NOT_STICKY }
        if (running) return START_STICKY
        running = true
        val restoredBySystem = intent == null // START_STICKY redelivery after the process was killed
        demo = intent?.getBooleanExtra("demo", true) ?: prevStatus()?.optBoolean("demo", true) ?: true
        val resume = restoredBySystem || intent?.getBooleanExtra("resume", false) == true
        for (k in listOf("steps", "steps_screen_off", "gnss_fixes", "gnss_fixes_screen_off", "enqueued", "flush_requests", "notifies", "errors_n")) st.put(k, 0)
        st.put("running", true).put("demo", demo).put("pid", Process.myPid()).put("started_wall", System.currentTimeMillis())
            .put("restored_by_system", restoredBySystem).put("sdk_int", Build.VERSION.SDK_INT).put("max_step_gap_ms", 0)
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "remiel:trip-agent").apply { setReferenceCounted(false); acquire(3 * 3600_000L) }
        outbox = Outbox(this)
        startGnss()
        scope.launch {
            try {
                val t0 = SystemClock.elapsedRealtimeNanos()
                val q = QuickJs.create(jsExec.asCoroutineDispatcher())
                q.memoryLimit = 64L * 1024 * 1024
                val src = readBundle(this@TripAgentService)
                q.evaluate<String>(src + "\n;\"loaded\"", "core.iife.js")
                st.put("qjs_version", q.version).put("bundle_sha16", sha16(src)).put("bundle_bytes", src.length)
                st.put("qjs_load_ms", (SystemClock.elapsedRealtimeNanos() - t0) / 1e6)
                qjs = q
                val prev = stateFile(this@TripAgentService)
                stateJson = if (resume && prev.exists()) { st.put("state_restored_from_file", true); prev.readText() }
                    else { st.put("state_restored_from_file", false); q.evaluate<String>("JSON.stringify(SafeTripCore.initial())") }
                // on-device parity: same call as research/r4b-quickjs-parity/run.mjs
                val p0 = SystemClock.elapsedRealtimeNanos()
                val par = q.evaluate<String>(PARITY_CALL)
                st.put("parity", JSONObject().put("sha16", sha16(par)).put("expected", EXPECTED_PARITY_SHA16)
                    .put("identical", sha16(par) == EXPECTED_PARITY_SHA16).put("bytes", par.length)
                    .put("ms", (SystemClock.elapsedRealtimeNanos() - p0) / 1e6))
                persistStatus()
                main.post { maybeStep("start") }
            } catch (t: Throwable) { fail("qjs_init", t) }
        }
        return START_STICKY
    }

    private fun prevStatus(): JSONObject? = try { JSONObject(statusFile(this).readText()) } catch (_: Throwable) { null }

    private fun goForeground(): Boolean {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(NotificationChannel(CH_FGS, "Trip agent", NotificationManager.IMPORTANCE_LOW))
            nm.createNotificationChannel(NotificationChannel(CH_ALERT, "Trip agent alerts", NotificationManager.IMPORTANCE_HIGH))
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n: Notification = NotificationCompat.Builder(this, CH_FGS)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation).setContentTitle("Remiel: контроль поездки (PoC)")
            .setContentText("PSP-агент в QuickJS: GNSS + сеть").setOngoing(true).setContentIntent(open).build()
        return try {
            val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
            ServiceCompat.startForeground(this, NOTIF_ID, n, type)
            true
        } catch (t: Throwable) { // Android 14+: SecurityException if location permission is missing
            st.put("running", false); fail("start_foreground", t); false
        }
    }

    @SuppressLint("MissingPermission")
    private fun startGnss() {
        lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            st.put("gnss_error", "ACCESS_FINE_LOCATION not granted"); return
        }
        try {
            st.put("gnss_provider_enabled", lm!!.isProviderEnabled(LocationManager.GPS_PROVIDER))
            lm!!.requestLocationUpdates(LocationManager.GPS_PROVIDER, 5000L, 0f, gnssListener, Looper.getMainLooper())
        } catch (t: Throwable) { st.put("gnss_error", "${t.javaClass.simpleName}: ${t.message}") }
    }

    /** Network sample (R4b NetworkSampler, reduced): VALIDATED flag + serving LTE RSRP / NR ssRsrp; UNAVAILABLE -> null. */
    @SuppressLint("MissingPermission")
    private fun netSample(): JSONObject {
        val o = JSONObject()
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = try { cm.getNetworkCapabilities(cm.activeNetwork) } catch (_: Throwable) { null }
        val net = when {
            caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) -> "none"
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) -> "validated"
            else -> "unvalidated"
        }
        o.put("net", net)
        o.put("transport", when { caps == null -> "none"; caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"; else -> "other" })
        var rsrp: Int? = null; var rat = "unknown"
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                val tm = getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
                for (c in tm.signalStrength?.cellSignalStrengths ?: emptyList()) {
                    if (c is CellSignalStrengthNr && c.ssRsrp != CellInfo.UNAVAILABLE) { rsrp = c.ssRsrp; rat = "nr"; break }
                    if (c is CellSignalStrengthLte && c.rsrp != CellInfo.UNAVAILABLE) { rsrp = c.rsrp; rat = "lte"; break }
                }
            } catch (t: Throwable) { o.put("rsrp_error", t.javaClass.simpleName) }
        }
        o.put("rat", rat); o.put("rsrp", rsrp ?: JSONObject.NULL)
        return o
    }

    private fun maybeStep(trigger: String) {
        if (!running || qjs == null || stepping) return
        val now = System.currentTimeMillis()
        if (now < nextDueWall) return
        stepping = true
        main.removeCallbacks(stepRunnable)
        val ns = netSample()
        val fix = lastFix
        val steps = st.optInt("steps")
        val km: Any = if (demo) Math.max(0.0, Math.round((3.0 - steps * 0.05) * 100) / 100.0) else JSONObject.NULL
        val sample = JSONObject().put("t", now).put("rsrp", ns.get("rsrp")).put("net", ns.getString("net"))
            .put("lat", fix?.latitude ?: 0.0).put("lon", fix?.longitude ?: 0.0).put("km_to_nocov", km)
        val screenOff = !pm.isInteractive
        scope.launch {
            try {
                val q = qjs!!
                val t0 = SystemClock.elapsedRealtimeNanos()
                val out = JSONObject(q.evaluate<String>("JSON.stringify(SafeTripCore.step($stateJson, $sample))"))
                val stepMs = (SystemClock.elapsedRealtimeNanos() - t0) / 1e6
                stateJson = out.getJSONObject("state").toString()
                writeAtomic(stateFile(this@TripAgentService), stateJson)
                val effects = out.getJSONArray("effects")
                var nextDelay = 10_000L
                for (i in 0 until effects.length()) {
                    val e = effects.getJSONObject(i)
                    when (e.getString("kind")) {
                        "enqueue" -> { val p = e.getJSONObject("payload"); outbox!!.append(e.getInt("seq"), p.getString("type"), p.toString()); inc("enqueued") }
                        "flush" -> { outbox!!.markFlush(e.getInt("upToSeq")); inc("flush_requests") }
                        "schedule_sample" -> nextDelay = (e.getLong("atMs") - now).coerceIn(1_000L, 120_000L)
                        "notify" -> { notifyAlert(e.getString("text")); inc("notifies") }
                    }
                }
                val last = st.optLong("last_step_wall", 0L)
                if (last > 0) st.put("max_step_gap_ms", Math.max(st.optLong("max_step_gap_ms"), now - last))
                inc("steps"); if (screenOff) inc("steps_screen_off")
                st.put("last_step_wall", now).put("last_trigger", trigger).put("last_step_ms", stepMs)
                    .put("qjs_step_ms_total", st.optDouble("qjs_step_ms_total", 0.0) + stepMs)
                    .put("last_sample", sample).put("last_net", ns).put("last_effects", effects)
                    .put("mode", JSONObject(stateJson).optString("mode")).put("outbox_rows", outbox!!.count())
                persistStatus()
                nextDueWall = now + nextDelay
                main.postDelayed(stepRunnable, nextDelay)
            } catch (t: Throwable) {
                fail("step", t); nextDueWall = now + 10_000L; main.postDelayed(stepRunnable, 10_000L)
            } finally { stepping = false }
        }
    }

    private fun notifyAlert(text: String) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(7200 + st.optInt("notifies"), NotificationCompat.Builder(this, CH_ALERT)
            .setSmallIcon(android.R.drawable.ic_dialog_alert).setContentTitle("Remiel PSP").setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_HIGH).build())
    }

    private fun inc(k: String) { st.put(k, st.optInt(k) + 1) }
    private fun fail(where: String, t: Throwable) {
        inc("errors_n"); st.put("last_error", "$where: ${t.javaClass.simpleName}: ${t.message}"); persistStatus()
    }

    @Synchronized private fun persistStatus() {
        try {
            st.put("updated_wall", System.currentTimeMillis())
            val s = st.toString()
            writeAtomic(statusFile(this), s)
            listener?.invoke(JSONObject(s))
        } catch (_: Throwable) {}
    }

    private fun shutdown(reason: String) {
        if (!running && qjs == null) return
        running = false
        main.removeCallbacks(stepRunnable)
        try { lm?.removeUpdates(gnssListener) } catch (_: Throwable) {}
        try { if (wake?.isHeld == true) wake?.release() } catch (_: Throwable) {}
        st.put("running", false).put("stopped_wall", System.currentTimeMillis()).put("stop_reason", reason)
        persistStatus()
        val q = qjs; qjs = null
        scope.launch { try { q?.close() } catch (_: Throwable) {}; outbox?.close() }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    }

    override fun onTaskRemoved(rootIntent: Intent?) { st.put("task_removed_wall", System.currentTimeMillis()); persistStatus() }
    override fun onDestroy() { shutdown("on_destroy"); super.onDestroy() }

    /** R5 B9-style outbox, reduced: append-only rows, flush marks rows (no HTTP endpoint in this PoC). */
    class Outbox(ctx: Context) : SQLiteOpenHelper(ctx, "agent-outbox.db", null, 1) {
        init { setWriteAheadLoggingEnabled(true) }
        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL("CREATE TABLE outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, seq INTEGER NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, created_ms INTEGER NOT NULL, flush_req INTEGER NOT NULL DEFAULT 0)")
        }
        override fun onUpgrade(db: SQLiteDatabase, o: Int, n: Int) {}
        fun append(seq: Int, kind: String, payload: String) {
            writableDatabase.insert("outbox", null, ContentValues().apply {
                put("seq", seq); put("kind", kind); put("payload", payload); put("created_ms", System.currentTimeMillis())
            })
        }
        fun markFlush(upTo: Int) { writableDatabase.execSQL("UPDATE outbox SET flush_req=1 WHERE seq<=?", arrayOf<Any>(upTo)) }
        fun count(): Long = DatabaseUtils.queryNumEntries(readableDatabase, "outbox")
        fun summary(n: Int): JSONObject {
            val db = readableDatabase
            val o = JSONObject().put("rows", count())
            db.rawQuery("SELECT kind, COUNT(*) FROM outbox GROUP BY kind", null).use { c -> val k = JSONObject(); while (c.moveToNext()) k.put(c.getString(0), c.getLong(1)); o.put("by_kind", k) }
            db.rawQuery("SELECT id, seq, kind, payload, created_ms, flush_req FROM outbox ORDER BY id DESC LIMIT ?", arrayOf(n.toString())).use { c ->
                val a = JSONArray()
                while (c.moveToNext()) a.put(JSONObject().put("id", c.getLong(0)).put("seq", c.getInt(1)).put("kind", c.getString(2))
                    .put("payload", JSONObject(c.getString(3))).put("created_ms", c.getLong(4)).put("flush_req", c.getInt(5)))
                o.put("last", a)
            }
            return o
        }
    }
}

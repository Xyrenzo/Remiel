package kz.remiel

import android.Manifest.permission.BLUETOOTH_CONNECT
import android.annotation.SuppressLint
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/**
 * Foreground service hosting the PSP agent. Kotlin owns the sources (GNSS, network, battery, OBD)
 * and interprets effects; every decision comes from the shared TypeScript agent in QuickJS.
 * All agent state is confined to one handler thread.
 */
class TripAgentService : Service() {
    companion object {
        private const val TAG = "RemielAgent"
        const val ACTION_START = "kz.remiel.agent.START"
        const val ACTION_RESUME = "kz.remiel.agent.RESUME"
        const val ACTION_STOP = "kz.remiel.agent.STOP"
        private const val PREFS = "remiel-agent-stats"
        private const val WAKE_MS = 12 * 3_600_000L

        @Volatile internal var current: TripAgentService? = null
        /** Set by the Capacitor plugin; receives (event name, JSON payload). */
        @Volatile internal var listener: ((String, JSONObject) -> Unit)? = null

        internal fun launch(context: Context, action: String) {
            ContextCompat.startForegroundService(context, Intent(context, TripAgentService::class.java).setAction(action))
        }

        /** Restore after the process was killed: resumes the stored trip once the app is visible again. */
        @JvmStatic
        fun resumeIfActive(context: Context) {
            val app = context.applicationContext
            Thread({
                if (current == null && app.hasLocation() && TripStore.get(app).active() != null) {
                    runCatching { launch(app, ACTION_RESUME) }.onFailure { Log.w(TAG, "resume failed", it) }
                }
            }, "remiel-resume").start()
        }

        internal fun stats(context: Context): JSONObject = runCatching {
            JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("stats", "{}")!!)
        }.getOrDefault(JSONObject())

        /** Snapshot built from durable storage, used when the service is not running. */
        internal fun storedSnapshot(context: Context): JSONObject {
            val store = TripStore.get(context)
            val trip = store.active()
            return snapshot(false, trip?.id, trip?.options?.optString("runtime", "quickjs"), trip?.state, stats(context),
                trip?.let { store.pending(it.id) } ?: 0L, null, null, null)
        }

        private fun snapshot(
            running: Boolean, tripId: String?, runtime: String?, state: JSONObject?, stats: JSONObject,
            pending: Long, error: String?, parity: Boolean?, lastSync: JSONObject?,
        ): JSONObject {
            // The bearer token never leaves the native side in snapshots.
            val visible = state?.let { JSONObject(it.toString()).apply { if (!isNull("token")) put("token", "redacted") } }
            return JSONObject()
                .put("running", running).put("tripId", jsonNull(tripId)).put("runtime", jsonNull(runtime))
                .put("state", jsonNull(visible)).put("restored", stats.optBoolean("restored"))
                .put("steps", stats.optLong("steps")).put("stepsWhileScreenOff", stats.optLong("stepsWhileScreenOff"))
                .put("maxStepGapMs", stats.optLong("maxStepGapMs")).put("pending", pending)
                .put("error", jsonNull(error)).put("pid", Process.myPid()).put("quickjsParity", jsonNull(parity))
                .put("lastSync", jsonNull(lastSync)).put("diagnostics", stats)
        }
    }

    private lateinit var thread: HandlerThread
    private lateinit var handler: Handler
    private val network = Executors.newSingleThreadExecutor()
    private val notices by lazy { TripNotifications(this) }
    private val store by lazy { TripStore.get(this) }
    private val power by lazy { getSystemService(PowerManager::class.java) }

    @Volatile private var tripId: String? = null
    @Volatile private var destroyed = false
    private var options = JSONObject()
    private var webview = false
    private var runtime: AgentRuntime? = null
    private var state: JSONObject? = null
    private var stats = JSONObject()
    private var error: String? = null
    private var lastSync: JSONObject? = null
    private var lastStepMono = 0L
    private var wake: PowerManager.WakeLock? = null
    private var sampler: NetworkSampler? = null
    private var obd: ObdSource? = null
    private var locations: LocationManager? = null
    private var gnssPeriodMs = 0L
    private var lastNetKey = ""
    private var lastNetMono = 0L
    private var lastBattery = -1
    private var lastBatteryMono = 0L
    private var deadlineRevision = -1L

    // A(iv): the WebView computes steps; the service still owns I/O.
    private val webQueue = ArrayDeque<JSONObject>()
    private var webEntry: JSONObject? = null
    private var webEntryId = 0L

    private val tickRunnable = Runnable {
        sampleBattery()
        dispatch(JSONObject().put("kind", "tick"))
    }

    private val gnss = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            count("gnssFixes")
            if (!power.isInteractive) count("gnssFixesScreenOff")
            if (!location.hasAccuracy()) return
            val fix = JSONObject().put("kind", "observed").put("t", location.time)
                .put("mono_ms", location.elapsedRealtimeNanos / 1_000_000)
                .put("lat", location.latitude).put("lon", location.longitude)
                .put("acc_m", location.accuracy.toDouble())
                .put("speed_mps", jsonNull(if (location.hasSpeed()) location.speed.toDouble() else null))
                .put("bearing", jsonNull(if (location.hasBearing()) location.bearing.toDouble() else null))
                .put("provider", location.provider ?: "gps")
            dispatch(JSONObject().put("kind", "gnss").put("fix", fix))
            sampler?.let { SignalLog.record(applicationContext, it, location) }
        }
        @Deprecated("Required below API 29")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) { count("gnssProviderDisabled") }
    }

    internal fun owns(id: String) = tripId == id
    internal fun tick() { post { dispatch(JSONObject().put("kind", "tick")) } }
    internal fun command(command: JSONObject) {
        post { dispatch(JSONObject().put("kind", "user").put("cmd", command)) }
    }
    internal fun withSnapshot(block: (JSONObject) -> Unit) { post { block(currentSnapshot()) } }
    internal fun pendingInput(block: (JSONObject?) -> Unit) { post { block(webEntry) } }
    internal fun applyStep(id: Long, next: JSONObject, effects: JSONArray, done: (String?) -> Unit) {
        post {
            val entry = webEntry
            if (!webview || entry == null || entry.getLong("id") != id) {
                done("Stale agent input ID")
            } else {
                webEntry = null
                try {
                    apply(next, effects, entry.getJSONObject("input").getString("kind"), entry.getJSONObject("now").getLong("wall_ms"))
                    done(error)
                } catch (e: Exception) {
                    done("${e.javaClass.simpleName}: ${e.message}")
                }
                pumpWebview()
            }
        }
    }

    private fun post(block: () -> Unit) {
        if (!destroyed) handler.post { if (!destroyed) guard(block) }
    }

    private fun guard(block: () -> Unit) {
        try { block() }
        catch (e: Throwable) {
            Log.e(TAG, "agent failure", e)
            error = "${e.javaClass.simpleName}: ${e.message}"
            publish()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        thread = HandlerThread("remiel-agent").apply { start() }
        handler = Handler(thread.looper)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            post { finish() }
            if (tripId == null) {
                store.stopActive()
                stopSelf()
            }
            return START_NOT_STICKY
        }
        val trip = store.active()
        if (!goForeground(trip)) {
            // Android refused a location service (permission revoked or background restart).
            if (trip != null) {
                notices.alert("interrupted", notices.text(R.string.trip_interrupted))
                TripSyncWorker.schedule(this, trip.id)
            }
            stopSelf()
            return START_NOT_STICKY
        }
        if (trip == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        current = this
        val fresh = intent?.action == ACTION_START
        val bySystem = intent == null
        post { begin(trip, fresh, bySystem) }
        return START_STICKY
    }

    private fun goForeground(trip: SavedTrip?): Boolean {
        val notification = notices.ongoing(trip?.options?.optString("runtime") == "webview")
        var type = 0
        if (Build.VERSION.SDK_INT >= 29) {
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            if (trip?.options?.optJSONObject("obd") != null &&
                (Build.VERSION.SDK_INT < 31 || hasPermission(BLUETOOTH_CONNECT))) {
                type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            }
        }
        return try {
            ServiceCompat.startForeground(this, TripNotifications.FOREGROUND_ID, notification, type)
            hasLocation()
        } catch (e: Exception) {
            Log.w(TAG, "startForeground refused", e)
            false
        }
    }

    private fun begin(trip: SavedTrip, fresh: Boolean, bySystem: Boolean) {
        if (tripId == trip.id) {
            options = trip.options
            publish()
            return
        }
        tripId = trip.id
        options = trip.options
        webview = options.optString("runtime") == "webview"
        val resumed = trip.state != null
        stats = if (resumed) stats(this) else JSONObject()
        stats.put("restored", resumed).put("startedWallMs", System.currentTimeMillis()).put("pid", Process.myPid())
        if (resumed) count("restores")
        if (bySystem) count("restartsBySystem")
        wake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "remiel:trip-agent").apply {
            setReferenceCounted(false)
            acquire(WAKE_MS)
        }
        // The same instance can receive a new trip before onDestroy.
        webQueue.clear()
        webEntry = null
        deadlineRevision = -1
        lastSync = null
        error = null
        lastStepMono = 0
        lastNetKey = ""
        lastBattery = -1
        runtime?.close()
        runtime = null
        // QuickJS also encodes the wire format in webview mode.
        val engine = AgentRuntime.create(this)
        runtime = engine
        stats.put("quickjsParity", engine.quickjsParity)
        state = trip.state ?: engine.initialState()
        startSources()
        if (resumed) dispatch(JSONObject().put("kind", "restored"))
        val plan = options.optJSONObject("plan")
        if (fresh && plan != null && plan.has("consent") && state!!.optString("trip") == "DRAFT") {
            val cmd = JSONObject().put("kind", "activate").put("plan", plan)
            options.optJSONObject("config")?.let { if (it.has("grace_s")) cmd.put("grace_s", it.getInt("grace_s")) }
            dispatch(JSONObject().put("kind", "user").put("cmd", cmd))
        }
        dispatch(JSONObject().put("kind", "tick"))
        publish()
    }

    private fun startSources() {
        sampler = NetworkSampler(applicationContext).also { source ->
            source.listen { sample -> val copy = JSONObject(sample.toString()); post { onNetwork(copy) } }
        }
        requestLocations(5_000)
        sampleBattery()
        options.optJSONObject("obd")?.let { config ->
            obd = ObdSource(applicationContext, config, { summary -> post { dispatch(JSONObject().put("kind", "obd").put("summary", summary)) } },
                { status -> post { stats.put("obd", status) } }).also { it.start() }
        }
    }

    @SuppressLint("MissingPermission")
    private fun requestLocations(periodMs: Long) {
        val period = periodMs.coerceIn(1_000, 60_000)
        if (period == gnssPeriodMs || !hasLocation()) return
        val manager = getSystemService(LocationManager::class.java) ?: return
        try {
            manager.removeUpdates(gnss)
            val provider = if (LocationManager.GPS_PROVIDER in manager.allProviders) LocationManager.GPS_PROVIDER
                else LocationManager.NETWORK_PROVIDER
            manager.requestLocationUpdates(provider, period, 0f, gnss, thread.looper)
            locations = manager
            gnssPeriodMs = period
            stats.put("gnssProvider", provider).put("gnssPeriodMs", period)
        } catch (e: Exception) {
            stats.put("gnssError", e.javaClass.simpleName)
        }
    }

    private fun onNetwork(raw: JSONObject) {
        val transport = raw.optString("transport", "unknown")
        raw.remove("available")
        raw.put("transport", if (transport in listOf("cellular", "wifi", "none", "unknown")) transport else "other")
        // Signal callbacks can arrive several times a second. Transport changes pass immediately.
        val key = "${raw.optString("transport")}/${raw.optBoolean("validated")}"
        val now = SystemClock.elapsedRealtime()
        if (key == lastNetKey && now - lastNetMono < 5_000) return
        if (key != lastNetKey) count("netTransitions")
        lastNetKey = key
        lastNetMono = now
        stats.put("network", key)
        dispatch(JSONObject().put("kind", "net").put("s", raw))
    }

    private fun sampleBattery() {
        val now = SystemClock.elapsedRealtime()
        if (lastBattery >= 0 && now - lastBatteryMono < 60_000) return
        val level = getSystemService(BatteryManager::class.java)?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: return
        lastBatteryMono = now
        if (level == lastBattery || level !in 0..100) return
        lastBattery = level
        dispatch(JSONObject().put("kind", "battery").put("pct", level))
    }

    private fun now() = JSONObject().put("wall_ms", System.currentTimeMillis()).put("mono_ms", SystemClock.elapsedRealtime())

    private fun dispatch(input: JSONObject) {
        val engine = runtime ?: return
        val previous = state ?: return
        if (webview) {
            if (webQueue.size >= 200) {
                val index = webQueue.indexOfFirst { it.getString("kind") in listOf("net", "gnss", "tick") }
                webQueue.removeAt(if (index >= 0) index else 0)
            }
            webQueue.addLast(input)
            pumpWebview()
            return
        }
        val time = now()
        val result = engine.step(previous, input, time)
        apply(result.getJSONObject("state"), result.getJSONArray("effects"), input.getString("kind"), time.getLong("wall_ms"))
    }

    private fun pumpWebview() {
        if (webEntry != null) return
        val input = webQueue.removeFirstOrNull() ?: return
        val entry = JSONObject().put("id", ++webEntryId).put("input", input).put("state", state).put("now", now())
        webEntry = entry
        listener?.invoke("agentInput", entry)
    }

    /** Commit first; effects run only after the transaction succeeded. */
    private fun apply(next: JSONObject, effects: JSONArray, event: String, wallMs: Long) {
        val id = tripId ?: return
        var save = false
        for (i in 0 until effects.length()) if (effects.getJSONObject(i).getString("kind") == "state.save") save = true
        if (save) store.commit(id, next, event, wallMs, effects)
        state = next
        error = null
        recordStep()
        for (i in 0 until effects.length()) {
            val effect = effects.getJSONObject(i)
            when (effect.getString("kind")) {
                "http.send" -> send(effect)
                "alarm.set" -> setAlarm(effect.getLong("in_ms"))
                "notify" -> {
                    count("notifications")
                    notices.alert(effect.getString("id"), message(effect.getString("code")))
                }
                "sos.offline" -> notices.alert("sos", notices.text(R.string.trip_sos_offline))
                "log" -> Log.i(TAG, "agent: " + effect.getString("code"))
            }
        }
        next.optJSONObject("sync_plan")?.let { requestLocations(it.optLong("sample_period_ms", 5_000)) }
        scheduleCheckIn(id, next)
        publish()
        val phase = next.optString("trip")
        if ((phase == "COMPLETED" || phase == "CANCELLED") && next.isNull("in_flight") && store.pending(id) == 0L) {
            handler.post { finish() }
        }
    }

    /** Local reminder only. The simulator owns the authoritative deadline. */
    private fun scheduleCheckIn(id: String, next: JSONObject) {
        val deadline = next.optJSONObject("last_acked_plan")?.optJSONObject("deadline") ?: return
        val revision = deadline.optLong("revision")
        if (revision == deadlineRevision) return
        deadlineRevision = revision
        notices.schedule(id, "checkin", deadline.getLong("conservative_at_server_ms") - System.currentTimeMillis())
    }

    private fun message(code: String) = notices.text(when (code) {
        "registration_pending" -> R.string.trip_registration_pending
        "registration_failed" -> R.string.trip_registration_failed
        "control_failed" -> R.string.trip_control_failed
        "recovery_pending" -> R.string.trip_recovery_pending
        else -> R.string.trip_sync_failed
    })

    private fun setAlarm(delayMs: Long) {
        val id = tripId ?: return
        handler.removeCallbacks(tickRunnable)
        handler.postDelayed(tickRunnable, delayMs.coerceAtLeast(250))
        // Backup for the case where the handler timer is delayed by the system.
        notices.schedule(id, "psp.tick", delayMs + 60_000)
        if (wake?.isHeld != true) wake?.acquire(WAKE_MS)
    }

    private fun send(effect: JSONObject) {
        val id = tripId ?: return
        val engine = runtime ?: return
        val request = effect.getJSONObject("request")
        val items = store.read(id, request)
        if (request.getString("kind") == "pings" && items.length() == 0) {
            // The WorkManager backstop already delivered and removed this range.
            val after = request.getLong("after_seq")
            val upTo = request.getLong("up_to_seq")
            val last = minOf(upTo, after + request.getInt("max_batch"))
            val acked = maxOf(state?.optLong("acked_up_to") ?: 0, minOf(store.acked(id), upTo))
            val result = JSONObject().put("request_id", effect.getLong("request_id")).put("trip_id", id)
                .put("kind", "pings_acked").put("acked_up_to", acked)
                .put("acked_seqs", JSONArray(((after + 1)..last).toList()))
            post { onSyncResult(result, null, 0, 0) }
            return
        }
        val prepared = try {
            engine.prepare(effect, items.toString())
        } catch (e: Exception) {
            Log.w(TAG, "request preparation failed", e)
            val failed = PspHttpSender.failure(effect, "outbox_read_failed", true).put("server_reached", true)
            post { onSyncResult(failed, null, 0, 0) }
            return
        }
        val endpoint = options.optJSONObject("sync")?.optString("endpoint").orEmpty()
        if (endpoint.isBlank()) {
            val failed = PspHttpSender.failure(effect, "simulator_not_configured", true)
            post { onSyncResult(failed, null, 0, 0) }
            return
        }
        val sent = prepared.getJSONArray("sent_seqs").length()
        network.execute {
            val started = SystemClock.elapsedRealtime()
            var response: JSONObject? = null
            var failure: JSONObject? = null
            try { response = PspHttpSender.execute(endpoint, prepared.getJSONObject("http")) }
            catch (_: IOException) { failure = PspHttpSender.failure(effect, "network_error", true) }
            catch (e: Exception) { failure = PspHttpSender.failure(effect, "invalid_simulator_request", false) }
            val rtt = SystemClock.elapsedRealtime() - started
            post {
                val result = failure ?: runtime!!.decode(effect, prepared, response!!)
                onSyncResult(result, response?.getInt("status"), sent, rtt)
            }
        }
    }

    private fun onSyncResult(result: JSONObject, http: Int?, sent: Int, rtt: Long) {
        val id = tripId ?: return
        val failed = result.getString("kind") == "failed"
        count(if (failed) "syncFailed" else "syncOk")
        if (!failed && !power.isInteractive) count("syncOkScreenOff")
        dispatch(JSONObject().put("kind", "sync_result").put("r", result))
        lastSync = JSONObject().put("sent", if (failed) 0 else sent).put("acked_up_to", store.acked(id))
            .put("http", jsonNull(http)).put("rtt_ms", rtt)
            .put("error", jsonNull(if (failed) result.optString("code") else null))
        publish()
    }

    private fun count(key: String) { stats.put(key, stats.optLong(key) + 1) }

    private fun recordStep() {
        val now = SystemClock.elapsedRealtime()
        val screenOff = !power.isInteractive
        count("steps")
        if (screenOff) count("stepsWhileScreenOff")
        if (lastStepMono > 0) {
            val gap = now - lastStepMono
            if (gap > stats.optLong("maxStepGapMs")) stats.put("maxStepGapMs", gap)
            if (screenOff && gap > stats.optLong("maxStepGapScreenOffMs")) stats.put("maxStepGapScreenOffMs", gap)
        }
        lastStepMono = now
    }

    private fun currentSnapshot(): JSONObject {
        val id = tripId
        return snapshot(!destroyed && id != null, id, if (webview) "webview" else "quickjs", state, JSONObject(stats.toString()),
            id?.let(store::pending) ?: 0L, error, runtime?.quickjsParity, lastSync)
    }

    private var lastPersistMono = 0L

    private fun publish(force: Boolean = false) {
        val snapshot = currentSnapshot()
        listener?.invoke("agentState", snapshot)
        val now = SystemClock.elapsedRealtime()
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("stats", stats.toString()).apply()
        if (force || now - lastPersistMono >= 5_000) {
            lastPersistMono = now
            // Readable with `adb pull` for the device checklist. Contains no token, plan or coordinates.
            runCatching {
                val directory = File(getExternalFilesDir(null), "diag").apply { mkdirs() }
                val report = JSONObject(snapshot.toString())
                report.put("state", jsonNull(state?.let {
                    JSONObject().put("trip", it.optString("trip")).put("connectivity", it.optString("connectivity"))
                        .put("seq", it.optLong("seq")).put("acked_up_to", it.optLong("acked_up_to"))
                        .put("alert", it.optString("alert"))
                })).put("written_wall_ms", System.currentTimeMillis())
                File(directory, "agent-status.json").writeText(report.toString(2))
            }
        }
    }

    private fun finish() {
        val id = tripId
        if (id != null) {
            notices.cancel(id, "psp.tick")
            notices.cancel(id, "checkin")
        }
        store.stopActive()
        stopSources()
        // Published without a trip ID, so the event and agent-status.json report running=false.
        tripId = null
        publish(force = true)
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun stopSources() {
        handler.removeCallbacks(tickRunnable)
        runCatching { locations?.removeUpdates(gnss) }
        locations = null
        gnssPeriodMs = 0
        sampler?.close()
        sampler = null
        obd?.close()
        obd = null
        wake?.let { if (it.isHeld) it.release() }
        wake = null
    }

    override fun onDestroy() {
        if (current === this) current = null
        handler.post {
            destroyed = true
            guard {
                stopSources()
                runtime?.close()
                runtime = null
            }
            thread.quitSafely()
        }
        network.shutdown()
        super.onDestroy()
    }
}

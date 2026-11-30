package kz.remiel.mobilepoc

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import androidx.core.content.ContextCompat
import com.dokar.quickjs.QuickJs
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import java.util.concurrent.Executors
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Bridge to TripAgentService (R4b contract `TripAgent`: start/stop/getState + event `agentState`). */
@CapacitorPlugin(
    name = "TripAgent",
    permissions = [
        Permission(alias = "location", strings = [Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION]),
        Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS]),
    ],
)
class TripAgentPlugin : Plugin() {
    private val bg = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    // QuickJS checks stack depth against the creating thread's stack: keep one runtime on one thread.
    private val qjsThread = Executors.newSingleThreadExecutor { r -> Thread(r, "parity-quickjs") }.asCoroutineDispatcher()

    override fun load() {
        TripAgentService.listener = { s -> notifyListeners("agentState", JSObject.fromJSONObject(s)) }
    }
    override fun handleOnDestroy() { TripAgentService.listener = null }

    @PluginMethod
    fun start(call: PluginCall) {
        val needNotif = Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED
        if (getPermissionState("location") != PermissionState.GRANTED || needNotif) {
            requestPermissionForAliases(arrayOf("location", "notifications"), call, "afterPerms"); return
        }
        doStart(call)
    }

    @PermissionCallback
    private fun afterPerms(call: PluginCall) {
        if (getPermissionState("location") != PermissionState.GRANTED) { call.reject("location permission denied"); return }
        doStart(call) // notifications denied -> FGS still runs, notification just hidden (Android 13+)
    }

    private fun doStart(call: PluginCall) {
        val i = Intent(context, TripAgentService::class.java).setAction(TripAgentService.ACTION_START)
            .putExtra("demo", call.getBoolean("demo", true)!!).putExtra("resume", call.getBoolean("resume", false)!!)
        try {
            ContextCompat.startForegroundService(context, i)
            call.resolve(JSObject().put("started", true).put("already_running", TripAgentService.running)
                .put("notifications", getPermissionState("notifications").toString()))
        } catch (t: Throwable) { call.reject("${t.javaClass.simpleName}: ${t.message}") }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        context.startService(Intent(context, TripAgentService::class.java).setAction(TripAgentService.ACTION_STOP))
        call.resolve()
    }

    /** Status + PSP state + outbox summary, read from files (works after the WebView/Activity was killed and reopened). */
    @PluginMethod
    fun getState(call: PluginCall) {
        bg.launch {
            try {
                val ctx = context
                val r = JSObject()
                r.put("service_running_in_this_process", TripAgentService.running)
                r.put("ui_pid", android.os.Process.myPid())
                val sf = TripAgentService.statusFile(ctx); val pf = TripAgentService.stateFile(ctx)
                r.put("status", if (sf.exists()) JSONObject(sf.readText()) else JSONObject.NULL)
                r.put("state", if (pf.exists()) JSONObject(pf.readText()) else JSONObject.NULL)
                r.put("outbox", TripAgentService.Outbox(ctx).let { o -> try { o.summary(5) } finally { o.close() } })
                call.resolve(r)
            } catch (t: Throwable) { call.reject("${t.javaClass.simpleName}: ${t.message}") }
        }
    }

    /** Stand-alone QuickJS parity run in the UI process (no service): same call/hash as r4b-quickjs-parity/run.mjs. */
    @PluginMethod
    fun parity(call: PluginCall) {
        CoroutineScope(qjsThread).launch {
            var q: QuickJs? = null
            try {
                val t0 = SystemClock.elapsedRealtimeNanos()
                q = QuickJs.create(qjsThread)
                val src = TripAgentService.readBundle(context)
                q.evaluate<String>(src + "\n;\"loaded\"", "core.iife.js")
                val loadMs = (SystemClock.elapsedRealtimeNanos() - t0) / 1e6
                val t1 = SystemClock.elapsedRealtimeNanos()
                val out = q.evaluate<String>(TripAgentService.PARITY_CALL)
                val callMs = (SystemClock.elapsedRealtimeNanos() - t1) / 1e6
                val t2 = SystemClock.elapsedRealtimeNanos()
                for (k in 0 until 200) q.evaluate<String>("JSON.stringify(SafeTripCore.simulate(1))")
                val stepMs = (SystemClock.elapsedRealtimeNanos() - t2) / 1e6 / 200
                val sha = TripAgentService.sha16(out)
                call.resolve(JSObject().put("qjs_version", q.version).put("bundle_sha16", TripAgentService.sha16(src))
                    .put("sha16", sha).put("expected", TripAgentService.EXPECTED_PARITY_SHA16)
                    .put("identical", sha == TripAgentService.EXPECTED_PARITY_SHA16).put("bytes", out.length)
                    .put("load_ms", loadMs).put("call_ms", callMs).put("single_step_ms", stepMs).put("output", out))
            } catch (t: Throwable) { call.reject("${t.javaClass.simpleName}: ${t.message}") } finally { try { q?.close() } catch (_: Throwable) {} }
        }
    }
}

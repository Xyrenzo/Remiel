package kz.remiel

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors
import org.json.JSONObject

@CapacitorPlugin(name = "TripAgent")
class TripAgentPlugin : Plugin() {
    private val worker = Executors.newSingleThreadExecutor()

    override fun load() {
        TripAgentService.listener = { event, data -> notifyListeners(event, JSObject.fromJSONObject(data)) }
    }

    @PluginMethod fun start(call: PluginCall) {
        if ((activity as? MainActivity)?.isOnScreen() != true) {
            return call.reject("Start the trip while the app is on screen", "NOT_FOREGROUND")
        }
        if (!context.hasLocation()) return call.reject("Location permission is required first", "PERMISSION_DENIED")
        submit(call) {
            val id = requireTripId(call.getString("tripId") ?: error("Trip ID required"))
            val runtime = call.getString("runtime") ?: "quickjs"
            require(runtime == "quickjs" || runtime == "webview") { "Unknown agent runtime" }
            val options = JSONObject(call.data.toString()).put("runtime", runtime)
            options.optJSONObject("sync")?.let { PspHttpSender.endpoint(it.getString("endpoint")) }
            check(TripAgentService.current?.owns(id) != false) { "Stop the current trip before starting another" }
            TripStore.get(context).activate(id, options)
            TripAgentService.launch(context, TripAgentService.ACTION_START)
            call.resolve()
        }
    }

    @PluginMethod fun stop(call: PluginCall) = submit(call) {
        if (TripAgentService.current != null) {
            context.startService(android.content.Intent(context, TripAgentService::class.java)
                .setAction(TripAgentService.ACTION_STOP))
        } else {
            TripStore.get(context).stopActive()
        }
        call.resolve()
    }

    @PluginMethod fun command(call: PluginCall) {
        val service = TripAgentService.current ?: return call.reject("Trip agent is not running", "NOT_RUNNING")
        if (call.getString("kind") == null) return call.reject("Command kind required")
        service.command(JSONObject(call.data.toString()))
        call.resolve()
    }

    @PluginMethod fun getState(call: PluginCall) = submit(call) {
        val service = TripAgentService.current
        if (service != null) {
            service.withSnapshot { call.resolve(JSObject.fromJSONObject(it)) }
        } else {
            call.resolve(JSObject.fromJSONObject(TripAgentService.storedSnapshot(context)))
        }
    }

    @PluginMethod fun getPendingInput(call: PluginCall) {
        val service = TripAgentService.current ?: return call.resolve(JSObject().put("entry", JSONObject.NULL))
        service.pendingInput { call.resolve(JSObject().put("entry", jsonNull(it))) }
    }

    @PluginMethod fun applyStep(call: PluginCall) {
        val service = TripAgentService.current ?: return call.reject("Trip agent is not running", "NOT_RUNNING")
        val id = call.data.optLong("id", -1)
        val state = call.getObject("state") ?: return call.reject("State required")
        val effects = call.getArray("effects") ?: return call.reject("Effects required")
        service.applyStep(id, state, effects) { error -> if (error == null) call.resolve() else call.reject(error) }
    }

    private fun submit(call: PluginCall, operation: () -> Unit) {
        worker.execute {
            try { operation() }
            catch (e: Exception) { call.reject(e.message ?: "Trip agent operation failed", "TRIP_AGENT_ERROR", e) }
        }
    }

    override fun handleOnDestroy() {
        TripAgentService.listener = null
        worker.shutdown()
    }
}

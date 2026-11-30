package kz.remiel

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Backstop: delivers queued pings when the service is not running. */
class TripSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val id = inputData.getString("tripId") ?: return@withContext Result.failure()
        val service = TripAgentService.current
        if (service?.owns(id) == true) {
            // A running agent owns the queue and its retry schedule.
            service.tick()
            return@withContext Result.success()
        }
        val store = TripStore.get(applicationContext)
        val trip = store.trip(id) ?: return@withContext Result.success()
        val sync = trip.options.optJSONObject("sync") ?: return@withContext Result.success()
        val token = trip.state?.nullableString("token") ?: sync.optString("token").takeUnless(String::isBlank)
            ?: return@withContext Result.success()
        if (store.pendingPings(id) == 0L) return@withContext Result.success()
        val outcome = AgentRuntime.create(applicationContext).use {
            PspHttpSender.flush(it, store, sync.optString("endpoint"), id, token, 100)
        }
        when {
            outcome.retryable -> Result.retry()
            !outcome.result.isNull("error") -> Result.failure()
            store.pendingPings(id) > 0 -> Result.retry()
            else -> Result.success()
        }
    }

    companion object {
        fun schedule(context: Context, id: String) {
            val request = OneTimeWorkRequestBuilder<TripSyncWorker>()
                .setInputData(workDataOf("tripId" to id))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS).build()
            WorkManager.getInstance(context).enqueueUniqueWork("remiel-trip-pings:$id", ExistingWorkPolicy.KEEP, request)
        }
    }
}

@CapacitorPlugin(name = "Outbox")
class OutboxPlugin : Plugin() {
    private val worker = Executors.newSingleThreadExecutor()
    private val store by lazy { TripStore.get(context) }

    @PluginMethod fun append(call: PluginCall) = submit(call) { id ->
        check(TripAgentService.current?.owns(id) != true) { "The active trip agent owns this queue" }
        val kind = call.getString("kind") ?: error("Record kind required")
        require(kind == "ping" || kind == "checkpoint") { "Only ping and checkpoint records are synchronized" }
        val seq = call.data.getLong("seq")
        val body = org.json.JSONObject(call.data.getJSONObject("payload").toString())
            .put("kind", kind).put("seq", seq).put("trip_id", id)
        store.append(id, seq, body)
        call.resolve()
    }

    @PluginMethod fun getStatus(call: PluginCall) = submit(call) { id ->
        call.resolve(JSObject().put("pending", store.pending(id)).put("acked_up_to", store.acked(id)))
    }

    @PluginMethod fun flush(call: PluginCall) = submit(call) { id ->
        check(TripAgentService.current?.owns(id) != true) { "The active trip agent owns this queue" }
        val endpoint = call.getString("endpoint") ?: error("Simulator endpoint required")
        val token = call.getString("token") ?: error("Trip token required")
        val outcome = AgentRuntime.create(context).use {
            PspHttpSender.flush(it, store, endpoint, id, token, call.getInt("maxBatch", 50)!!)
        }
        call.resolve(JSObject.fromJSONObject(outcome.result))
    }

    private fun submit(call: PluginCall, operation: (String) -> Unit) {
        worker.execute {
            try { operation(requireTripId(call.getString("tripId") ?: error("Trip ID required"))) }
            catch (e: Exception) { call.reject(e.message ?: "Outbox operation failed", "OUTBOX_ERROR", e) }
        }
    }

    override fun handleOnDestroy() { worker.shutdown() }
}

internal fun org.json.JSONObject.nullableString(key: String): String? =
    if (isNull(key)) null else getString(key).takeUnless(String::isBlank)

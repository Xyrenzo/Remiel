package kz.remiel

import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.telephony.*
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject

internal class NetworkSampler(private val context: Context) : AutoCloseable {
    private val handler = Handler(Looper.getMainLooper())
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private val telephony = context.getSystemService(TelephonyManager::class.java)
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var telephonyCallback: Any? = null
    @Volatile private var listener: ((JSObject) -> Unit)? = null

    @SuppressLint("MissingPermission")
    fun snapshot(strength: SignalStrength? = null): JSObject {
        val network = runCatching { connectivity?.let { it.getNetworkCapabilities(it.activeNetwork) } }.getOrNull()
        val transports = listOf(
            NetworkCapabilities.TRANSPORT_VPN to "vpn",
            NetworkCapabilities.TRANSPORT_WIFI to "wifi",
            NetworkCapabilities.TRANSPORT_CELLULAR to "cellular",
            NetworkCapabilities.TRANSPORT_ETHERNET to "ethernet",
            NetworkCapabilities.TRANSPORT_BLUETOOTH to "bluetooth",
        )
        val transport = if (network == null) "none"
            else transports.firstOrNull { network.hasTransport(it.first) }?.second ?: "other"
        val cells = if (Build.VERSION.SDK_INT >= 29) runCatching {
            (strength ?: telephony?.signalStrength)?.cellSignalStrengths.orEmpty()
        }.getOrDefault(emptyList()) else emptyList()
        val cell = (if (Build.VERSION.SDK_INT >= 29) cells.filterIsInstance<CellSignalStrengthNr>()
            .firstOrNull { valid(it.ssRsrp) != null } else null)
            ?: cells.filterIsInstance<CellSignalStrengthLte>().firstOrNull { valid(it.rsrp) != null }
            ?: cells.firstOrNull()
        val result = JSObject()
        fun field(key: String, value: Any?) { result.put(key, value ?: JSONObject.NULL) }
        field("t", System.currentTimeMillis())
        field("transport", transport)
        field("validated", network?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true)
        field("available", cell != null)
        field("level", valid(cell?.level ?: strength?.level))
        field("rssi", when (cell) {
            is CellSignalStrengthLte -> if (Build.VERSION.SDK_INT >= 29) valid(cell.rssi) else null
            is CellSignalStrengthGsm -> if (Build.VERSION.SDK_INT >= 30) valid(cell.rssi) else null
            else -> null
        })
        when {
            Build.VERSION.SDK_INT >= 29 && cell is CellSignalStrengthNr -> {
                field("rat", "nr")
                field("rsrp", valid(cell.ssRsrp))
                field("rsrq", valid(cell.ssRsrq))
                field("sinr", valid(cell.ssSinr))
            }
            cell is CellSignalStrengthLte -> {
                field("rat", "lte")
                field("rsrp", valid(cell.rsrp))
                field("rsrq", valid(cell.rsrq))
                field("sinr", valid(cell.rssnr))
            }
            else -> {
                field("rat", when (cell) {
                    is CellSignalStrengthGsm -> "gsm"
                    is CellSignalStrengthWcdma -> "wcdma"
                    is CellSignalStrengthCdma -> "cdma"
                    else -> null
                })
                field("rsrp", null)
                field("rsrq", null)
                field("sinr", null)
            }
        }
        fillFromCellInfo(result)
        return result
    }

    /**
     * Some modems leave RSRQ/SINR empty in SignalStrength but report them for the registered cell
     * (seen on the test phone, CPH2591). Fills only missing values of the same radio technology.
     */
    @SuppressLint("MissingPermission")
    private fun fillFromCellInfo(result: JSObject) {
        val rat = result.optString("rat")
        if (Build.VERSION.SDK_INT < 29 || !context.hasPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)) return
        if (!result.isNull("rsrq") && !result.isNull("sinr")) return
        val cells = runCatching { telephony?.allCellInfo }.getOrNull().orEmpty().filter { it.isRegistered }
        for (info in cells) {
            val values = when {
                rat == "lte" && info is CellInfoLte -> info.cellSignalStrength.let { listOf(it.rsrp, it.rsrq, it.rssnr) }
                rat == "nr" && info is CellInfoNr -> (info.cellSignalStrength as CellSignalStrengthNr)
                    .let { listOf(it.ssRsrp, it.ssRsrq, it.ssSinr) }
                else -> continue
            }
            listOf("rsrp", "rsrq", "sinr").forEachIndexed { index, key ->
                val value = valid(values[index])
                if (result.isNull(key) && value != null) result.put(key, value)
            }
            if (!result.isNull("rsrq") && !result.isNull("sinr")) return
        }
    }

    /**
     * What the phone can say about cellular coverage here (@remiel/coverage): the generation it is
     * registered on, or "none" when the modem reports no service. Null when the reading would say nothing
     * about the place: airplane mode, no SIM, radio off, or no location permission.
     */
    @SuppressLint("MissingPermission")
    fun coverageReading(): JSONObject? {
        val tm = telephony ?: return null
        if (Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1) return null
        if (tm.simState != TelephonyManager.SIM_STATE_READY) return null
        if (!context.hasPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)) return null
        // serviceState needs READ_PHONE_STATE on some versions; the cell list below is enough without it.
        val service = runCatching { tm.serviceState?.state }.getOrNull()
        if (service == ServiceState.STATE_POWER_OFF) return null
        val cells = runCatching { tm.allCellInfo }.getOrNull() ?: return null
        val registered = cells.firstOrNull { it.isRegistered }
        val registeredOnNetwork = tm.networkOperator.orEmpty().isNotEmpty()
        val type: String
        var level: Int? = null
        when {
            service == ServiceState.STATE_OUT_OF_SERVICE || service == ServiceState.STATE_EMERGENCY_ONLY -> type = "none"
            registered != null -> {
                type = generation(registered)
                // SignalStrength.getLevel() is the primary measure; the cell list reports level 0 on some modems.
                level = (if (Build.VERSION.SDK_INT >= 28) runCatching { tm.signalStrength?.level }.getOrNull() else null)
                    ?: if (Build.VERSION.SDK_INT >= 28) cellLevel(registered) else null
            }
            !registeredOnNetwork -> type = "none"
            else -> type = "unknown"
        }
        val operator = tm.simOperatorName.orEmpty().ifBlank { null }
        return JSONObject().put("networkType", type).put("signalLevel", level ?: JSONObject.NULL)
            .put("operator", operator ?: JSONObject.NULL)
    }

    private fun generation(cell: CellInfo): String = when {
        Build.VERSION.SDK_INT >= 29 && cell is CellInfoNr -> "5G"
        cell is CellInfoLte -> "4G"
        cell is CellInfoWcdma -> "3G"
        Build.VERSION.SDK_INT >= 29 && cell is CellInfoTdscdma -> "3G"
        cell is CellInfoGsm -> "2G"
        else -> "unknown"
    }

    private fun cellLevel(cell: CellInfo): Int? = when {
        Build.VERSION.SDK_INT >= 29 && cell is CellInfoNr -> cell.cellSignalStrength.level
        cell is CellInfoLte -> cell.cellSignalStrength.level
        cell is CellInfoWcdma -> cell.cellSignalStrength.level
        cell is CellInfoGsm -> cell.cellSignalStrength.level
        else -> null
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun listen(onSample: (JSObject) -> Unit) {
        close()
        listener = onSample
        val nc = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = emit()
            override fun onLost(network: Network) = emit()
        }
        runCatching { connectivity?.registerDefaultNetworkCallback(nc, handler) }.onSuccess {
            if (connectivity != null) networkCallback = nc
        }
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                val tc = object : TelephonyCallback(), TelephonyCallback.SignalStrengthsListener {
                    override fun onSignalStrengthsChanged(signalStrength: SignalStrength) = emit(signalStrength)
                }
                telephony?.registerTelephonyCallback(context.mainExecutor, tc)
                telephonyCallback = tc
            } else {
                val pc = object : PhoneStateListener() {
                    override fun onSignalStrengthsChanged(signalStrength: SignalStrength?) = emit(signalStrength)
                }
                telephony?.listen(pc, PhoneStateListener.LISTEN_SIGNAL_STRENGTHS)
                telephonyCallback = pc
            }
        } catch (_: RuntimeException) {
            // Connectivity and periodic snapshots remain available when callbacks are denied.
        }
        emit()
    }

    private fun emit(strength: SignalStrength? = null) { listener?.invoke(snapshot(strength)) }

    @Suppress("DEPRECATION")
    override fun close() {
        listener = null
        networkCallback?.let { runCatching { connectivity?.unregisterNetworkCallback(it) } }
        networkCallback = null
        val cb = telephonyCallback
        if (Build.VERSION.SDK_INT >= 31 && cb is TelephonyCallback) {
            runCatching { telephony?.unregisterTelephonyCallback(cb) }
        } else if (cb is PhoneStateListener) {
            runCatching { telephony?.listen(cb, PhoneStateListener.LISTEN_NONE) }
        }
        telephonyCallback = null
    }

    private fun valid(sample: Int?): Int? = sample?.takeUnless { it == CellInfo.UNAVAILABLE || it == Int.MIN_VALUE }
}

@CapacitorPlugin(name = "CellSignal")
class CellSignalPlugin : Plugin() {
    private val sampler by lazy { NetworkSampler(context.applicationContext) }

    @PluginMethod fun getSnapshot(call: PluginCall) {
        val sample = sampler.snapshot()
        // Aliases for the S8 UI reader (`ts`, `cells[]`); the contract fields stay flat.
        val cells = com.getcapacitor.JSArray()
        if (sample.optBoolean("available")) {
            cells.put(JSObject().put("registered", true).put("rsrp", sample.get("rsrp"))
                .put("rsrq", sample.get("rsrq")).put("rssnr", sample.get("sinr")))
        }
        call.resolve(sample.put("ts", sample.getLong("t")).put("cells", cells))
    }

    /** One coverage reading for the signal log, or `{ reading: null }` when it would say nothing. */
    @PluginMethod fun coverageReading(call: PluginCall) {
        call.resolve(JSObject().put("reading", sampler.coverageReading() ?: JSONObject.NULL))
    }
    /** Lets the trip service write samples while the app is in the background. */
    @PluginMethod fun setSignalLog(call: PluginCall) {
        SignalLog.setEnabled(context, call.getBoolean("enabled") == true)
        call.resolve()
    }
    @PluginMethod fun readSignalLog(call: PluginCall) {
        call.resolve(JSObject().put("lines", SignalLog.read(context)))
    }
    @PluginMethod fun clearSignalLog(call: PluginCall) {
        SignalLog.clear(context)
        call.resolve()
    }
    @PluginMethod fun startListening(call: PluginCall) {
        activity.runOnUiThread {
            sampler.listen { notifyListeners("signal", it) }
            call.resolve()
        }
    }
    @PluginMethod fun stopListening(call: PluginCall) {
        activity.runOnUiThread {
            sampler.close()
            call.resolve()
        }
    }
    override fun handleOnDestroy() { sampler.close() }
}

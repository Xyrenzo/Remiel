package kz.remiel.mobilepoc

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.telephony.*
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * PoC local plugin: mobile network + per-cell signal quality.
 * - getSnapshot(): network type, data state, ConnectivityManager VALIDATED flag, per-cell RSRP/RSRQ/RSSNR/RSSI (LTE),
 *   ssRsrp/ssRsrq/ssSinr (NR), dBm (GSM/WCDMA), ASU, level. CellInfo.UNAVAILABLE -> null (+ name in null_fields).
 * - startListening(): TelephonyCallback.SignalStrengthsListener (API 31+) or PhoneStateListener fallback; emits "signal".
 */
@CapacitorPlugin(
    name = "CellSignal",
    permissions = [
        Permission(alias = "phone", strings = [Manifest.permission.READ_PHONE_STATE]),
        Permission(alias = "location", strings = [Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION]),
    ],
)
class CellSignalPlugin : Plugin() {
    private val tm: TelephonyManager by lazy { context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager }
    private val cm: ConnectivityManager by lazy { context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager }
    private var callback: Any? = null // TelephonyCallback (31+) or PhoneStateListener
    private val executor = Executors.newSingleThreadExecutor()

    @PluginMethod
    override fun checkPermissions(call: PluginCall) = call.resolve(permJson())

    @PluginMethod
    override fun requestPermissions(call: PluginCall) {
        if (getPermissionState("phone") == PermissionState.GRANTED && getPermissionState("location") == PermissionState.GRANTED) {
            call.resolve(permJson()); return
        }
        requestPermissionForAliases(arrayOf("phone", "location"), call, "permsCallback")
    }

    @PermissionCallback
    private fun permsCallback(call: PluginCall) = call.resolve(permJson())

    private fun permJson() = JSObject().apply {
        put("phone", getPermissionState("phone").toString())
        put("location", getPermissionState("location").toString())
    }

    @PluginMethod
    fun getSnapshot(call: PluginCall) {
        try { call.resolve(snapshot("poll")) } catch (e: Exception) { call.reject("snapshot failed: ${e.javaClass.simpleName}: ${e.message}", e) }
    }

    @SuppressLint("MissingPermission")
    private fun snapshot(trigger: String): JSObject {
        val errors = JSArray()
        val nullReasons = JSObject()
        val out = JSObject()
        val phoneOk = getPermissionState("phone") == PermissionState.GRANTED
        val locOk = getPermissionState("location") == PermissionState.GRANTED
        out.put("ts", System.currentTimeMillis())
        out.put("trigger", trigger)
        out.put("sdk_int", Build.VERSION.SDK_INT)
        out.put("permissions", JSObject().apply { put("read_phone_state", if (phoneOk) "granted" else "denied"); put("fine_location", if (locOk) "granted" else "denied") })

        // --- network type / data state (READ_PHONE_STATE needed for getDataNetworkType on 30+)
        out.put("network_type", if (phoneOk) safe(errors, "network_type") { netTypeName(tm.dataNetworkType) } ?: "unknown" else "no-permission")
        if (!phoneOk) nullReasons.put("network_type", "READ_PHONE_STATE not granted")
        out.put("data_state", dataStateName(tm.dataState))
        out.put("data_activity", safe(errors, "data_activity") { tm.dataActivity.toString() })
        out.put("sim_state", simStateName(tm.simState))
        out.put("operator", tm.networkOperatorName?.ifBlank { null })
        out.put("operator_numeric", tm.networkOperator?.ifBlank { null })
        out.put("roaming", safe(errors, "roaming") { tm.isNetworkRoaming })
        out.put("service_state", if (phoneOk && locOk && Build.VERSION.SDK_INT >= 26) safe(errors, "service_state") { serviceStateName(tm.serviceState?.state) } else null)

        // --- ConnectivityManager: is there VALIDATED internet right now?
        out.put("connectivity", safe(errors, "connectivity") {
            val n = cm.activeNetwork
            val caps = n?.let { cm.getNetworkCapabilities(it) }
            JSObject().apply {
                val t = JSArray()
                if (caps != null) {
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) t.put("cellular")
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) t.put("wifi")
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH)) t.put("bluetooth")
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) t.put("ethernet")
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) t.put("vpn")
                }
                put("active_transport", t)
                put("internet", caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true)
                put("validated", caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true)
                put("not_metered", caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED))
                put("link_down_kbps", caps?.linkDownstreamBandwidthKbps)
                put("link_up_kbps", caps?.linkUpstreamBandwidthKbps)
            }
        })

        // --- per-cell readings
        val cells = JSArray()
        // (a) SignalStrength.getCellSignalStrengths() (API 29+) — serving cell(s), no location permission needed
        if (Build.VERSION.SDK_INT >= 29) {
            safe(errors, "signal_strength") { tm.signalStrength?.cellSignalStrengths?.forEach { cells.put(strengthJson(it, true, "signal_strength")) } }
        } else nullReasons.put("signal_strength", "API < 29: getCellSignalStrengths unavailable")
        // (b) getAllCellInfo() — serving + neighbours with identity; needs ACCESS_FINE_LOCATION (+ location services ON)
        if (locOk) {
            safe(errors, "all_cell_info") {
                val infos = tm.allCellInfo
                if (infos == null || infos.isEmpty()) nullReasons.put("cell_info", "getAllCellInfo() returned ${if (infos == null) "null" else "empty"} (location services off? no SIM? modem asleep?)")
                infos?.forEach { ci -> cellInfoJson(ci)?.let { cells.put(it) } }
            }
        } else nullReasons.put("cell_info", "ACCESS_FINE_LOCATION not granted")
        out.put("cells", cells)
        out.put("null_reasons", nullReasons)
        out.put("errors", errors)
        return out
    }

    private fun v(x: Int?): Int? = if (x == null || x == CellInfo.UNAVAILABLE || x == Int.MIN_VALUE) null else x
    private fun v(x: Long?): Long? = if (x == null || x == CellInfo.UNAVAILABLE_LONG) null else x

    private fun strengthJson(s: CellSignalStrength, registered: Boolean?, source: String): JSObject {
        val o = JSObject()
        val nulls = JSArray()
        fun put(k: String, x: Int?) { val y = v(x); o.put(k, y ?: JSONObject.NULL); if (y == null) nulls.put(k) }
        o.put("source", source)
        o.put("registered", registered ?: JSONObject.NULL)
        put("dbm", s.dbm); put("asu_level", s.asuLevel); put("level_0_4", s.level)
        when (s) {
            is CellSignalStrengthLte -> {
                o.put("type", "lte")
                if (Build.VERSION.SDK_INT >= 26) { put("rsrp", s.rsrp); put("rsrq", s.rsrq); put("rssnr", s.rssnr); put("cqi", s.cqi) } else listOf("rsrp", "rsrq", "rssnr", "cqi").forEach { put(it, null) }
                put("ta", s.timingAdvance); put("rssi", if (Build.VERSION.SDK_INT >= 29) s.rssi else null)
            }
            is CellSignalStrengthGsm -> { o.put("type", "gsm"); put("ber", if (Build.VERSION.SDK_INT >= 29) s.bitErrorRate else null); put("rssi", if (Build.VERSION.SDK_INT >= 30) s.rssi else null); put("ta", if (Build.VERSION.SDK_INT >= 26) s.timingAdvance else null) }
            is CellSignalStrengthWcdma -> { o.put("type", "wcdma"); put("ecno", if (Build.VERSION.SDK_INT >= 30) s.ecNo else null) }
            is CellSignalStrengthCdma -> { o.put("type", "cdma") }
            else -> {
                if (Build.VERSION.SDK_INT >= 29 && s is CellSignalStrengthNr) {
                    o.put("type", "nr"); put("ss_rsrp", s.ssRsrp); put("ss_rsrq", s.ssRsrq); put("ss_sinr", s.ssSinr); put("csi_rsrp", s.csiRsrp); put("csi_rsrq", s.csiRsrq); put("csi_sinr", s.csiSinr)
                } else if (Build.VERSION.SDK_INT >= 29 && s is CellSignalStrengthTdscdma) { o.put("type", "tdscdma"); put("rscp", s.rscp) }
                else o.put("type", "unknown")
            }
        }
        o.put("null_fields", nulls)
        return o
    }

    private fun cellInfoJson(ci: CellInfo): JSObject? {
        val o: JSObject = when (ci) {
            is CellInfoLte -> strengthJson(ci.cellSignalStrength, ci.isRegistered, "cell_info").apply {
                val id = ci.cellIdentity
                put("mcc", if (Build.VERSION.SDK_INT >= 28) id.mccString else null); put("mnc", if (Build.VERSION.SDK_INT >= 28) id.mncString else null)
                put("ci", v(id.ci)); put("tac", v(id.tac)); put("pci", v(id.pci)); put("earfcn", if (Build.VERSION.SDK_INT >= 24) v(id.earfcn) else null)
            }
            is CellInfoGsm -> strengthJson(ci.cellSignalStrength, ci.isRegistered, "cell_info").apply {
                val id = ci.cellIdentity
                put("mcc", if (Build.VERSION.SDK_INT >= 28) id.mccString else null); put("mnc", if (Build.VERSION.SDK_INT >= 28) id.mncString else null)
                put("ci", v(id.cid)); put("tac", v(id.lac))
            }
            is CellInfoWcdma -> strengthJson(ci.cellSignalStrength, ci.isRegistered, "cell_info").apply {
                val id = ci.cellIdentity
                put("mcc", if (Build.VERSION.SDK_INT >= 28) id.mccString else null); put("mnc", if (Build.VERSION.SDK_INT >= 28) id.mncString else null)
                put("ci", v(id.cid)); put("tac", v(id.lac)); put("pci", v(id.psc))
            }
            is CellInfoCdma -> strengthJson(ci.cellSignalStrength, ci.isRegistered, "cell_info")
            else -> if (Build.VERSION.SDK_INT >= 29 && ci is CellInfoNr) {
                strengthJson(ci.cellSignalStrength, ci.isRegistered, "cell_info").apply {
                    val id = ci.cellIdentity as CellIdentityNr
                    put("mcc", id.mccString); put("mnc", id.mncString); put("ci", v(id.nci)); put("tac", v(id.tac)); put("pci", v(id.pci)); put("earfcn", v(id.nrarfcn))
                }
            } else return null
        }
        if (Build.VERSION.SDK_INT >= 28) o.put("connection_status", ci.cellConnectionStatus)
        return o
    }

    @PluginMethod
    fun startListening(call: PluginCall) {
        stopInternal()
        val main = Handler(Looper.getMainLooper())
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                val cb = object : TelephonyCallback(), TelephonyCallback.SignalStrengthsListener, TelephonyCallback.DataConnectionStateListener {
                    override fun onSignalStrengthsChanged(signalStrength: SignalStrength) = emit("signal_strengths_changed")
                    override fun onDataConnectionStateChanged(state: Int, networkType: Int) = emit("data_connection_state_changed")
                }
                tm.registerTelephonyCallback(executor, cb)
                callback = cb
                call.resolve(JSObject().put("mode", "TelephonyCallback"))
            } else {
                main.post {
                    @Suppress("DEPRECATION")
                    val l = object : PhoneStateListener() {
                        @Deprecated("Deprecated in Java")
                        override fun onSignalStrengthsChanged(signalStrength: SignalStrength?) = emit("signal_strengths_changed")
                        @Deprecated("Deprecated in Java")
                        override fun onDataConnectionStateChanged(state: Int, networkType: Int) = emit("data_connection_state_changed")
                    }
                    @Suppress("DEPRECATION")
                    tm.listen(l, PhoneStateListener.LISTEN_SIGNAL_STRENGTHS or PhoneStateListener.LISTEN_DATA_CONNECTION_STATE)
                    callback = l
                    call.resolve(JSObject().put("mode", "PhoneStateListener"))
                }
            }
        } catch (e: Exception) { call.reject("startListening failed: ${e.javaClass.simpleName}: ${e.message}", e) }
    }

    private fun emit(trigger: String) {
        try { notifyListeners("signal", snapshot(trigger)) } catch (_: Exception) { }
    }

    @PluginMethod
    fun stopListening(call: PluginCall) { stopInternal(); call.resolve() }

    private fun stopInternal() {
        val cb = callback ?: return
        if (Build.VERSION.SDK_INT >= 31 && cb is TelephonyCallback) {
            tm.unregisterTelephonyCallback(cb)
        } else if (cb is PhoneStateListener) {
            @Suppress("DEPRECATION")
            tm.listen(cb, PhoneStateListener.LISTEN_NONE)
        }
        callback = null
    }

    override fun handleOnDestroy() { stopInternal(); super.handleOnDestroy() }

    private inline fun <T> safe(errors: JSArray, what: String, f: () -> T): T? =
        try { f() } catch (e: SecurityException) { errors.put("$what: SecurityException ${e.message}"); null } catch (e: Exception) { errors.put("$what: ${e.javaClass.simpleName} ${e.message}"); null }

    private fun netTypeName(t: Int) = when (t) {
        TelephonyManager.NETWORK_TYPE_GPRS -> "GPRS"; TelephonyManager.NETWORK_TYPE_EDGE -> "EDGE"; TelephonyManager.NETWORK_TYPE_UMTS -> "UMTS"
        TelephonyManager.NETWORK_TYPE_HSDPA -> "HSDPA"; TelephonyManager.NETWORK_TYPE_HSUPA -> "HSUPA"; TelephonyManager.NETWORK_TYPE_HSPA -> "HSPA"
        TelephonyManager.NETWORK_TYPE_HSPAP -> "HSPAP"; TelephonyManager.NETWORK_TYPE_LTE -> "LTE"; TelephonyManager.NETWORK_TYPE_NR -> "NR"
        TelephonyManager.NETWORK_TYPE_GSM -> "GSM"; TelephonyManager.NETWORK_TYPE_TD_SCDMA -> "TD_SCDMA"; TelephonyManager.NETWORK_TYPE_IWLAN -> "IWLAN"
        TelephonyManager.NETWORK_TYPE_UNKNOWN -> "UNKNOWN"; else -> "TYPE_$t"
    }
    private fun dataStateName(s: Int) = when (s) {
        TelephonyManager.DATA_CONNECTED -> "DATA_CONNECTED"; TelephonyManager.DATA_CONNECTING -> "DATA_CONNECTING"
        TelephonyManager.DATA_DISCONNECTED -> "DATA_DISCONNECTED"; TelephonyManager.DATA_SUSPENDED -> "DATA_SUSPENDED"
        else -> if (Build.VERSION.SDK_INT >= 30 && s == TelephonyManager.DATA_DISCONNECTING) "DATA_DISCONNECTING" else "DATA_$s"
    }
    private fun simStateName(s: Int) = when (s) {
        TelephonyManager.SIM_STATE_READY -> "READY"; TelephonyManager.SIM_STATE_ABSENT -> "ABSENT"; TelephonyManager.SIM_STATE_PIN_REQUIRED -> "PIN_REQUIRED"
        TelephonyManager.SIM_STATE_UNKNOWN -> "UNKNOWN"; else -> "STATE_$s"
    }
    private fun serviceStateName(s: Int?) = when (s) {
        ServiceState.STATE_IN_SERVICE -> "IN_SERVICE"; ServiceState.STATE_OUT_OF_SERVICE -> "OUT_OF_SERVICE"
        ServiceState.STATE_EMERGENCY_ONLY -> "EMERGENCY_ONLY"; ServiceState.STATE_POWER_OFF -> "POWER_OFF"; null -> null; else -> "STATE_$s"
    }
}

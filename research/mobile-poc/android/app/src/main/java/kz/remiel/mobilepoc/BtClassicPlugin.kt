package kz.remiel.mobilepoc

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.Context
import android.os.Build
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * PoC local plugin: Bluetooth Classic bonded-device list (ELM327 OBD adapters are usually SPP / Classic).
 * Android 12+ (API 31): BLUETOOTH_CONNECT runtime permission; <= 30: legacy BLUETOOTH (install-time).
 */
@CapacitorPlugin(
    name = "BtClassic",
    permissions = [Permission(alias = "connect", strings = [Manifest.permission.BLUETOOTH_CONNECT])],
)
class BtClassicPlugin : Plugin() {
    @PluginMethod
    fun listBonded(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= 31 && getPermissionState("connect") != PermissionState.GRANTED) {
            requestPermissionForAlias("connect", call, "afterPerm")
            return
        }
        call.resolve(bonded())
    }

    @PermissionCallback
    private fun afterPerm(call: PluginCall) = call.resolve(bonded())

    @SuppressLint("MissingPermission")
    private fun bonded(): JSObject {
        val out = JSObject()
        val perm = if (Build.VERSION.SDK_INT >= 31) getPermissionState("connect").toString() else "legacy_install_time"
        out.put("permission", perm)
        val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        out.put("adapter_present", adapter != null)
        val list = JSArray()
        if (adapter == null) { out.put("enabled", false); out.put("devices", list); return out }
        try {
            out.put("enabled", adapter.isEnabled)
            for (d in adapter.bondedDevices ?: emptySet()) {
                val o = JSObject()
                o.put("name", d.name)
                o.put("address", d.address)
                o.put("type", when (d.type) {
                    BluetoothDevice.DEVICE_TYPE_CLASSIC -> "classic"; BluetoothDevice.DEVICE_TYPE_LE -> "le"
                    BluetoothDevice.DEVICE_TYPE_DUAL -> "dual"; else -> "unknown"
                })
                o.put("bond_state", if (d.bondState == BluetoothDevice.BOND_BONDED) "bonded" else d.bondState.toString())
                val bc: BluetoothClass? = d.bluetoothClass
                o.put("device_class", bc?.deviceClass)
                o.put("major_class", bc?.majorDeviceClass)
                val uu = JSArray(); d.uuids?.forEach { uu.put(it.uuid.toString()) }
                o.put("uuids", uu)
                o.put("spp", d.uuids?.any { it.uuid.toString().startsWith("00001101") } == true)
                list.put(o)
            }
        } catch (e: SecurityException) {
            out.put("error", "SecurityException: " + e.message)
        }
        out.put("devices", list)
        return out
    }
}

package kz.remiel

import android.Manifest.permission.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

internal fun Context.hasPermission(permission: String): Boolean =
    ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

internal fun Context.hasLocation(): Boolean =
    hasPermission(ACCESS_FINE_LOCATION) || hasPermission(ACCESS_COARSE_LOCATION)

@CapacitorPlugin(
    name = "MobilePermissions",
    permissions = [
        Permission(alias = "location", strings = [ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION]),
        Permission(alias = "backgroundLocation", strings = [ACCESS_BACKGROUND_LOCATION]),
        Permission(alias = "bluetoothScan", strings = [BLUETOOTH_SCAN]),
        Permission(alias = "bluetoothConnect", strings = [BLUETOOTH_CONNECT]),
        Permission(alias = "notifications", strings = [POST_NOTIFICATIONS]),
    ],
)
class MobilePermissionsPlugin : Plugin() {
    private fun status(): JSObject = JSObject().apply {
        put("location", if (context.hasLocation()) "granted" else getPermissionState("location").toString())
        put("backgroundLocation", when {
            Build.VERSION.SDK_INT < 29 && context.hasLocation() -> "granted"
            Build.VERSION.SDK_INT < 29 -> getPermissionState("location").toString()
            else -> getPermissionState("backgroundLocation").toString()
        })
        put("bluetoothScan", if (Build.VERSION.SDK_INT < 31)
            (if (context.hasPermission(ACCESS_FINE_LOCATION)) "granted" else getPermissionState("location").toString())
            else getPermissionState("bluetoothScan").toString())
        put("bluetoothConnect", if (Build.VERSION.SDK_INT < 31) "granted" else getPermissionState("bluetoothConnect").toString())
        put("notifications", if (Build.VERSION.SDK_INT < 33) {
            if (androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()) "granted" else "denied"
        } else getPermissionState("notifications").toString())
    }

    @PluginMethod fun getStatus(call: PluginCall) = call.resolve(status())

    @PluginMethod
    fun request(call: PluginCall) {
        val permission = call.getString("permission")
        val alias = when (permission) {
            "location" -> "location"
            "backgroundLocation" -> when {
                !context.hasLocation() -> return call.reject("Foreground location permission comes first", "PERMISSION_DENIED")
                Build.VERSION.SDK_INT >= 30 && !context.hasPermission(ACCESS_BACKGROUND_LOCATION) ->
                    return launchSettings(call, includeStatus = true)
                Build.VERSION.SDK_INT == 29 -> "backgroundLocation"
                else -> return call.resolve(status())
            }
            "bluetoothScan" -> if (Build.VERSION.SDK_INT < 31) "location" else "bluetoothScan"
            "bluetoothConnect" -> if (Build.VERSION.SDK_INT < 31) return call.resolve(status()) else "bluetoothConnect"
            "notifications" -> if (Build.VERSION.SDK_INT < 33) return call.resolve(status()) else "notifications"
            else -> return call.reject("Unknown permission")
        }
        requestPermissionForAlias(alias, call, "permissionResult")
    }

    @PermissionCallback
    private fun permissionResult(call: PluginCall) = call.resolve(status())

    @PluginMethod fun openSettings(call: PluginCall) = launchSettings(call, includeStatus = false)

    private fun launchSettings(call: PluginCall, includeStatus: Boolean) {
        try {
            activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
            if (includeStatus) call.resolve(status()) else call.resolve()
        } catch (e: RuntimeException) {
            call.reject("App settings unavailable", "UNAVAILABLE", e)
        }
    }
}

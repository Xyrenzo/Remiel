package kz.remiel

import androidx.appcompat.app.AppCompatDelegate
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Matches the activity's day/night mode to the theme chosen in the app (src/theme.ts). Without it the
 * native date picker and dialogs follow the phone: a black picker over the light theme.
 * The manifest handles uiMode changes, so the activity is not recreated.
 */
@CapacitorPlugin(name = "Appearance")
class AppearancePlugin : Plugin() {
    @PluginMethod fun setNightMode(call: PluginCall) {
        val mode = when (call.getString("mode")) {
            "light" -> AppCompatDelegate.MODE_NIGHT_NO
            "dark" -> AppCompatDelegate.MODE_NIGHT_YES
            "system" -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
            else -> return call.reject("mode must be system, light or dark", "BAD_MODE")
        }
        val activity = activity ?: return call.reject("No activity", "UNAVAILABLE")
        activity.runOnUiThread {
            activity.delegate.localNightMode = mode
            call.resolve()
        }
    }
}

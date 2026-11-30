package kz.remiel

import android.content.Intent
import android.net.Uri
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject

@CapacitorPlugin(name = "SmsHandoff")
class SmsHandoffPlugin : Plugin() {
    @PluginMethod
    fun compose(call: PluginCall) {
        val to = call.getString("to") ?: return call.reject("Recipient required")
        val body = call.getString("body") ?: return call.reject("Message required")
        // An empty recipient leaves the choice to the user in the SMS app.
        if (to.isNotEmpty() && !to.matches(Regex("\\+?[0-9]{3,15}"))) return call.reject("Invalid recipient")
        val intent = Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", to, null)).putExtra("sms_body", body)
        try {
            activity.startActivity(intent)
            call.resolve(JSObject().put("launched", true).put("error", JSONObject.NULL))
        } catch (_: RuntimeException) {
            call.resolve(JSObject().put("launched", false).put("error", "SMS composer unavailable"))
        }
    }
}

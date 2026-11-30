package kz.remiel.mobilepoc

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** R4b `SmsHandoff`: ACTION_SENDTO smsto:<to> with sms_body; the user presses "send" in the SMS app (no SEND_SMS permission). */
@CapacitorPlugin(name = "SmsHandoff")
class SmsHandoffPlugin : Plugin() {
    @PluginMethod
    fun compose(call: PluginCall) {
        val to = call.getString("to", "")!!
        val body = call.getString("body", "")!!
        val i = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + Uri.encode(to))).putExtra("sms_body", body)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val handler = i.resolveActivity(context.packageManager)
        try {
            context.startActivity(i)
            call.resolve(JSObject().put("launched", true).put("handler", handler?.packageName ?: "unresolved(package visibility)").put("uri", i.data.toString()))
        } catch (e: ActivityNotFoundException) {
            call.resolve(JSObject().put("launched", false).put("error", "no SMS app: " + e.message))
        }
    }
}

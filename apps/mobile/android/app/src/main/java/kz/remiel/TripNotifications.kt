package kz.remiel

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import java.util.Locale

/**
 * Notification texts follow the language the app had when the trip was started (kept for receivers
 * that run after a process restart or reboot). Without one the phone's language applies; the default
 * resources are Russian.
 */
internal object NoticeLanguage {
    private const val PREFS = "remiel-notices"
    private val supported = setOf("kk", "ru", "en")

    fun save(context: Context, language: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("language", language.takeIf { it in supported }).apply()
    }

    fun localized(context: Context): Context {
        val language = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("language", null)
            ?: return context
        val configuration = Configuration(context.resources.configuration)
        configuration.setLocale(Locale.forLanguageTag(language))
        return context.createConfigurationContext(configuration)
    }
}

internal class TripNotifications(private val context: Context) {
    companion object {
        const val FOREGROUND_ID = 7101
        private const val TRACK_CHANNEL = "remiel-trip"
        private const val ALERT_CHANNEL = "remiel-trip-reminders"
    }

    fun text(id: Int): String = NoticeLanguage.localized(context).getString(id)

    private val notifications get() = context.getSystemService(NotificationManager::class.java)
    private val alarms get() = context.getSystemService(AlarmManager::class.java)
    private fun openApp() = PendingIntent.getActivity(context, 0,
        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun channels() {
        notifications?.createNotificationChannel(NotificationChannel(
            TRACK_CHANNEL, text(R.string.trip_channel), NotificationManager.IMPORTANCE_LOW))
        notifications?.createNotificationChannel(NotificationChannel(
            ALERT_CHANNEL, text(R.string.trip_alert_channel), NotificationManager.IMPORTANCE_DEFAULT))
    }

    fun ongoing(webview: Boolean): Notification {
        channels()
        return NotificationCompat.Builder(context, TRACK_CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(text(R.string.trip_active))
            .setContentText(text(if (webview) R.string.trip_webview else R.string.trip_quickjs))
            .setOnlyAlertOnce(true).setOngoing(true).setContentIntent(openApp()).build()
    }

    fun alert(tag: String, message: String) {
        channels()
        val notification = NotificationCompat.Builder(context, ALERT_CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(message).setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setAutoCancel(true).setContentIntent(openApp()).build()
        runCatching { notifications?.notify(tag, 7102, notification) }
    }

    private fun alarmIntent(trip: String, id: String, flags: Int): PendingIntent? {
        val intent = Intent(context, TripAlarmReceiver::class.java)
            .setData(Uri.Builder().scheme("remiel").authority("alarm").appendPath(trip).appendPath(id).build())
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or flags)
    }

    fun schedule(trip: String, id: String, delayMs: Long) {
        val alarm = alarmIntent(trip, id, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
        alarms?.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime() + delayMs.coerceAtLeast(1_000), alarm)
    }

    fun cancel(trip: String, id: String) {
        alarmIntent(trip, id, PendingIntent.FLAG_NO_CREATE)?.let { alarms?.cancel(it); it.cancel() }
    }
}

class TripAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val parts = intent.data?.pathSegments ?: return
        if (parts.size != 2) return
        val trip = parts[0]
        val alarm = parts[1]
        val service = TripAgentService.current
        if (service?.owns(trip) == true) {
            if (alarm == "checkin") TripNotifications(context).run { alert(alarm, text(R.string.trip_checkin)) }
            service.tick()
        } else {
            val pending = goAsync()
            Thread({
                try {
                    if (TripStore.get(context).active()?.id == trip) {
                        TripNotifications(context).run { alert("interrupted", text(R.string.trip_checkin)) }
                        TripSyncWorker.schedule(context, trip)
                    }
                } finally { pending.finish() }
            }, "remiel-trip-alarm").start()
        }
    }
}

class TripBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val pending = goAsync()
        Thread({
            try {
                val active = TripStore.get(context).active()
                if (active != null) {
                    TripNotifications(context).run { alert("boot", text(R.string.trip_interrupted)) }
                    TripSyncWorker.schedule(context, active.id)
                }
            } finally { pending.finish() }
        }, "remiel-trip-boot").start()
    }
}

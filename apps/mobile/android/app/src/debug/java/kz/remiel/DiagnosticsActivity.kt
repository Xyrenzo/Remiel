package kz.remiel

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.Manifest.permission.*
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.InputType
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.llamatik.library.platform.GenStream
import com.llamatik.library.platform.LlamaBridge
import java.nio.LongBuffer
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

/** Debug builds only: device checks for the native layer, independent of the web UI. */
class DiagnosticsActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var endpoint: EditText
    private lateinit var obdAddress: EditText
    private lateinit var phone: EditText
    private lateinit var output: TextView
    private lateinit var status: TextView
    private var report = ""
    private var visible = false

    private val refresh = object : Runnable {
        override fun run() {
            val service = TripAgentService.current
            if (service != null) service.withSnapshot { show(it) }
            else thread { show(TripAgentService.storedSnapshot(applicationContext)) }
            if (visible) main.postDelayed(this, 2_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("diagnostics", MODE_PRIVATE)
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(32, 64, 32, 64)
        }
        fun text(value: String) = TextView(this).also {
            it.text = value
            it.setTextIsSelectable(true)
            column.addView(it)
        }
        fun field(hint: String, key: String) = EditText(this).also {
            it.hint = hint
            it.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            it.setSingleLine()
            it.setText(prefs.getString(key, ""))
            column.addView(it)
        }
        fun button(label: String, action: () -> Unit) = Button(this).also {
            it.text = label
            it.isAllCaps = false
            it.setOnClickListener {
                prefs.edit().putString("endpoint", endpoint.text.toString())
                    .putString("obd", obdAddress.text.toString()).apply()
                try { action() } catch (e: Exception) { log("Ошибка: ${e.message}") }
            }
            column.addView(it, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        text("Remiel · проверка устройства (debug). Уведомления уходят только в локальный симулятор PSP.")
        endpoint = field("Симулятор PSP, например http://192.168.1.10:8787", "endpoint")
        button("1. Разрешения: геолокация, уведомления, Bluetooth") { requestBasics() }
        button("1б. Геолокация «всегда» (для восстановления после kill)") { openAppSettings() }
        button("1в. Настройки батареи") { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
        button("2. Старт тестовой поездки") { startTrip(null) }
        button("Прибыл (arrived)") { command("arrived") }
        button("Ручной SOS в симулятор (manual_sos)") { command("manual_sos") }
        button("Повторить синхронизацию (retry_sync)") { command("retry_sync") }
        button("3. Остановить поездку") {
            if (TripAgentService.current != null) {
                startService(Intent(this, TripAgentService::class.java).setAction(TripAgentService.ACTION_STOP))
            } else TripStore.get(this).stopActive()
        }
        status = text("…")
        button("Сигнал сети (снимок)") {
            NetworkSampler(applicationContext).use { log(it.snapshot().toString(2)) }
        }
        button("Спаренные Bluetooth-устройства") {
            ObdTransport(applicationContext).use { log(it.bonded().toString(2)) }
        }
        obdAddress = field("MAC адаптера ELM327 (SPP)", "obd")
        button("2б. Старт поездки с OBD (только чтение, машина припаркована)") {
            val address = obdAddress.text.toString().trim().uppercase()
            require(address.matches(Regex("([0-9A-F]{2}:){5}[0-9A-F]{2}"))) { "Нужен MAC вида AA:BB:CC:DD:EE:FF" }
            startTrip(JSONObject().put("kind", "spp").put("address", address))
        }
        phone = field("Номер для проверки SMS-черновика", "phone")
        button("SMS-черновик (отправка только вручную, не отправляйте)") {
            val to = phone.text.toString().trim()
            require(to.matches(Regex("\\+?[0-9]{3,15}"))) { "Введите номер" }
            startActivity(Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", to, null))
                .putExtra("sms_body", "Remiel: тест SMS-черновика. Не отправлять."))
        }
        button("Проверить ONNX Runtime, llama.cpp, QuickJS") { probeRuntimes() }
        button("Модели из files/models: загрузить и замерить") { measureModels() }
        button("Поделиться отчётом") {
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_TEXT, report), "Отчёт Remiel"))
        }
        output = text("")
        setContentView(ScrollView(this).apply { addView(column) })
    }

    override fun onResume() {
        super.onResume()
        visible = true
        main.post(refresh)
        TripAgentService.resumeIfActive(this)
    }

    override fun onPause() {
        visible = false
        main.removeCallbacks(refresh)
        super.onPause()
    }

    private fun show(snapshot: JSONObject) = main.post {
        val state = snapshot.optJSONObject("state")
        val diagnostics = snapshot.optJSONObject("diagnostics") ?: JSONObject()
        val lines = mutableListOf(
            "running=${snapshot.optBoolean("running")} restored=${snapshot.optBoolean("restored")} pid=${snapshot.opt("pid")}",
            "quickjsParity=${snapshot.opt("quickjsParity")} error=${snapshot.opt("error")}",
            "trip=${state?.optString("trip")} connectivity=${state?.optString("connectivity")} alert=${state?.optString("alert")}",
            "seq=${state?.optLong("seq")} acked=${state?.optLong("acked_up_to")} pending=${snapshot.optLong("pending")}",
            "steps=${snapshot.optLong("steps")} screenOff=${snapshot.optLong("stepsWhileScreenOff")}",
            "maxStepGapMs=${snapshot.optLong("maxStepGapMs")} screenOffGapMs=${diagnostics.optLong("maxStepGapScreenOffMs")}",
            "gnss=${diagnostics.optLong("gnssFixes")} gnssScreenOff=${diagnostics.optLong("gnssFixesScreenOff")}",
            "syncOk=${diagnostics.optLong("syncOk")} syncOkScreenOff=${diagnostics.optLong("syncOkScreenOff")} syncFailed=${diagnostics.optLong("syncFailed")}",
            "restores=${diagnostics.optLong("restores")} restartsBySystem=${diagnostics.optLong("restartsBySystem")}",
            "lastSync=${snapshot.opt("lastSync")}",
        )
        status.text = lines.joinToString("\n")
        report = "device=${Build.MANUFACTURER} ${Build.MODEL} sdk=${Build.VERSION.SDK_INT}\n" +
            lines.joinToString("\n") + "\n\n" + output.text
    }

    private fun log(value: String) = main.post { output.text = "$value\n\n${output.text}".take(20_000) }

    private fun requestBasics() {
        val wanted = mutableListOf(ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= 31) wanted += listOf(BLUETOOTH_CONNECT, BLUETOOTH_SCAN)
        if (Build.VERSION.SDK_INT >= 33) wanted += POST_NOTIFICATIONS
        requestPermissions(wanted.toTypedArray(), 1)
    }

    private fun openAppSettings() = startActivity(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))

    private fun command(kind: String) {
        val service = TripAgentService.current ?: return run { log("Сервис не запущен") }
        val command = JSONObject().put("kind", kind)
        service.command(command)
        log("Команда $kind передана агенту")
    }

    private fun startTrip(obd: JSONObject?) {
        require(hasLocation()) { "Сначала дайте разрешение на геолокацию" }
        require(TripAgentService.current == null && TripStore.get(this).active() == null) { "Сначала остановите поездку" }
        val base = endpoint.text.toString().trim()
        if (base.isNotEmpty()) PspHttpSender.endpoint(base)
        thread {
            try {
                var policy = JSONObject().put("policy_version", "psp-simulator-v1")
                    .put("completed_retention_s", 604_800).put("alert_retention_s", 2_592_000)
                if (base.isNotEmpty()) {
                    runCatching {
                        PspHttpSender.execute(base, JSONObject().put("method", "GET").put("path", "/policy")
                            .put("headers", JSONObject()))
                    }.onSuccess { policy = it.getJSONObject("body") }
                        .onFailure { log("/policy недоступен: ${it.message}. Регистрация повторится позже.") }
                }
                fun randomHex() = ByteArray(32).also(SecureRandom()::nextBytes).joinToString("") { "%02x".format(it) }
                val tripId = UUID.randomUUID().toString()
                val pinHash = MessageDigest.getInstance("SHA-256").digest("test:$tripId".toByteArray())
                    .joinToString("") { "%02x".format(it) }
                val plan = JSONObject().put("trip_id", tripId).put("registration_nonce", randomHex())
                    .put("route_edge_ids", JSONArray().put("fixture:edge")).put("synthetic", true)
                    .put("eta", JSONObject().put("method", "deterministic").put("expected_s", 3_600)
                        .put("conservative_s", 5_400).put("deadline_s", 5_400).put("grace_s", 3_600))
                    .put("consent", JSONObject().put("accepted", true)
                        .put("policy_version", policy.getString("policy_version"))
                        .put("completed_retention_s", policy.getLong("completed_retention_s"))
                        .put("alert_retention_s", policy.getLong("alert_retention_s")))
                    .put("contacts", JSONArray().put("test:friend")).put("pin_hash", pinHash)
                val options = JSONObject().put("tripId", tripId).put("runtime", "quickjs").put("plan", plan)
                    .put("config", JSONObject().put("grace_s", 3_600))
                if (base.isNotEmpty()) options.put("sync", JSONObject().put("endpoint", base))
                if (obd != null) options.put("obd", obd)
                TripStore.get(applicationContext).activate(tripId, options)
                main.post {
                    TripAgentService.launch(this, TripAgentService.ACTION_START)
                    log("Тестовая поездка $tripId запущена")
                }
            } catch (e: Exception) {
                log("Ошибка запуска: ${e.message}")
            }
        }
    }

    /** Timings on dummy input: proves that the runtimes load and run, not answer quality. */
    private fun measureModels() {
        thread {
            val files = modelsDirectory()?.walkTopDown()?.filter { it.isFile }?.toList().orEmpty()
            if (files.isEmpty()) return@thread run { log("В ${modelsDirectory()?.path} нет моделей") }
            for (file in files) {
                log("Загрузка ${file.name} (${file.length() / 1_000_000} МБ)…")
                try {
                    val started = SystemClock.elapsedRealtime()
                    if (file.extension == "onnx") measureEmbedder(file.path, started)
                    else if (file.extension == "gguf") measureLlm(file.path, started)
                } catch (e: Throwable) {
                    log("${file.name}: FAIL ${e.javaClass.simpleName}: ${e.message}")
                }
            }
        }
    }

    private fun measureEmbedder(path: String, started: Long) {
        val env = OrtEnvironment.getEnvironment()
        OrtSession.SessionOptions().use { options ->
            options.setIntraOpNumThreads(4)
            env.createSession(path, options).use { session ->
                val loaded = SystemClock.elapsedRealtime() - started
                val ids = LongArray(32) { if (it == 0) 0L else if (it == 31) 2L else 100L + it }
                val feeds = session.inputNames.associateWith { name ->
                    val values = when (name) {
                        "input_ids" -> ids
                        "attention_mask" -> LongArray(32) { 1 }
                        else -> LongArray(32)
                    }
                    OnnxTensor.createTensor(env, LongBuffer.wrap(values), longArrayOf(1, 32))
                }
                try {
                    val run = SystemClock.elapsedRealtime()
                    session.run(feeds).use { log("ONNX OK: load $loaded мс, run(32 токена) ${SystemClock.elapsedRealtime() - run} мс") }
                } finally { feeds.values.forEach(OnnxTensor::close) }
            }
        }
    }

    private fun measureLlm(path: String, started: Long) {
        check(LlamaBridge.initGenerateModel(path)) { "llama.cpp не загрузил модель" }
        try {
            val loaded = SystemClock.elapsedRealtime() - started
            LlamaBridge.updateGenerateParams(0f, 32, 1f, 1, 1f, 512, 4, true, false, 512, 0)
            var tokens = 0
            var first = 0L
            var failure: String? = null
            val run = SystemClock.elapsedRealtime()
            LlamaBridge.generateStream("Перед дальней поездкой по пустыне проверьте", object : GenStream {
                override fun onDelta(text: String) {
                    if (tokens++ == 0) first = SystemClock.elapsedRealtime()
                }
                override fun onComplete() {}
                override fun onError(message: String) { failure = message }
            })
            val decode = SystemClock.elapsedRealtime() - first
            val rate = if (tokens > 1 && decode > 0) (tokens - 1) * 1000.0 / decode else 0.0
            log("llama.cpp ${failure ?: "OK"}: load $loaded мс, TTFT ${if (tokens > 0) first - run else -1} мс, " +
                "$tokens токенов, ${"%.2f".format(rate)} ток/с")
        } finally { LlamaBridge.shutdown() }
    }

    private fun probeRuntimes() {
        thread {
            val ort = runCatching { OrtEnvironment.getEnvironment().version }.fold({ "OK $it" }, { "FAIL ${it.javaClass.simpleName}" })
            val llama = try { LlamaBridge.getModelPath("native-library-probe"); "OK библиотека загружена" }
                catch (e: Throwable) { "FAIL ${e.javaClass.simpleName}" }
            val started = System.nanoTime()
            val quickjs = runCatching { AgentRuntime.create(applicationContext).use { it.quickjsParity } }
                .fold({ "parity=$it за ${(System.nanoTime() - started) / 1_000_000} мс" }, { "FAIL ${it.message}" })
            log("ONNX Runtime: $ort\nllama.cpp: $llama\nQuickJS агент: $quickjs\nМодели: ${modelsDirectory()?.path}")
        }
    }
}

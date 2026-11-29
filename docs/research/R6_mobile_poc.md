# R6 — Android PoC (Phase 0): Capacitor 8 + Kotlin-плагины + TripAgentService/QuickJS

Статус документа: **черновик, обновляется по мере сборки и тестов**. Агент MOB-PoC, 2026-11-28 (UTC+5).
Код PoC: `research/mobile-poc/` (изолирован, это не продуктовый код). Журнал прогресса: `research/mobile-poc/PROGRESS.md`.
Метки: **VERIFIED on device**, **VERIFIED build-only** (собрано или проверено на десктопе, но не на телефоне), **FAILED** (с точной ошибкой), **NOT TESTED**.

---

## 0. TL;DR

- Проект готов к сборке: web-часть собрана, офлайн-проверка бандла прошла, `npx cap sync android` выполнен. Нативная часть написана: 6 локальных Kotlin-плагинов и `TripAgentService`.
- **APK пока не собран.** JDK 21 появился к 2026-11-29 13:25: Oracle JDK 21.0.12.1 в `C:\Program Files\Java\jdk-21.0.12.1`, User `JAVA_HOME`. **Android SDK к 13:25 по-прежнему не установлен**: нет `%LOCALAPPDATA%\Android\Sdk`, `ANDROID_HOME` и `ANDROID_SDK_ROOT`. Сборка выполняется одной командой (§3), как только SDK появится.
- Гейт R4b (вариант A(ii)) подготовлен так: `TripAgentService` (FGS `location`) держит QuickJS (`quickjs-kt` 1.0.19) и исполняет **тот же** IIFE-бандл PSP (`public/agent/core.iife.js`), который грузит и WebView. Kotlin выполняет только I/O и интерпретирует эффекты: SQLite outbox, таймер, уведомления. Состояние пишется в файл после каждого шага.
- Подтверждено на десктопе: rolldown-бандл из `research/r4b-quickjs-parity/core/psp.ts` даёт в Node тот же parity-хэш `d4c7862e495fc61c`, что и esbuild-бандл в R4b. Значит, бандлер не влияет на результат. На телефоне тот же хэш проверяют дважды: в QuickJS внутри сервиса и в V8 WebView (кнопка 9p).
- Найдено несовместимостей до сборки: **2**. (1) `quickjs-kt` 1.0.19 скомпилирован с метаданными Kotlin 2.4.21, а компилятор Kotlin 2.2.20 из Capacitor 8 их не читает. Поэтому KGP поднят до 2.4.21 для всего проекта; плагины Capacitor берут `rootProject.ext.kotlin_version`. (2) У `com.llamatik:library-android` 1.10.1 `minSdk 26`, а у приложения 24. Решено через `tools:overrideLibrary="com.llamatik"` плюс runtime-guard `SDK_INT >= 26` в `LlmRuntimePlugin`.

---

## 1. Окружение

| Компонент | Версия / состояние |
|---|---|
| ОС | Windows 11 Pro 10.0.26300 |
| Node | v24.16.0 |
| JDK для Gradle | **Oracle JDK 21.0.12.1** (`C:\Program Files\Java\jdk-21.0.12.1`), найден 2026-11-29 13:25. JBR 25.0.3 из Android Studio не использовать: Gradle 8.14.3 с ним не работает |
| Android SDK | **нужен** `%LOCALAPPDATA%\Android\Sdk`: platform-tools, `platforms;android-36`, `build-tools;35.0.0`. **На 2026-11-29 13:25 не установлен** |
| Эмулятор | не используется (только физический телефон) |

Версии стека (зафиксированы в `package.json` и `android/variables.gradle`):

| Слой | Версия |
|---|---|
| Capacitor core/android/cli | 8.6.3 |
| AGP / Gradle / compileSdk / targetSdk / minSdk | 8.13.0 / 8.14.3 / 36 / 36 / 24 |
| Kotlin Gradle Plugin | **2.4.21** (в шаблоне Capacitor было 2.2.20, причина подъёма в §0) |
| kotlinx-coroutines-android | 1.11.0 (это runtime-зависимость quickjs-kt; её же читают `@capacitor/filesystem` и `@capacitor/geolocation`) |
| QuickJS | `io.github.dokar3:quickjs-kt` 1.0.19 (AAR 1.9 MB, `libquickjs.so` arm64 ≈ 0.98 MB) |
| LLM | `com.llamatik:library-android` 1.10.1 (AAR 52 MB; arm64 `libllama_jni.so` 24 MB + `libllama`/`ggml*`/`libomp`/`libwhisper` ≈ 11 MB) |
| ONNX Runtime | `com.microsoft.onnxruntime:onnxruntime-android` 1.32.0 |
| transformers.js | `@huggingface/transformers` 4.3.2 (onnxruntime-web WASM 26.9 MB в бандле) |
| Модель эмбеддингов | `Xenova/multilingual-e5-small`, `onnx/model_quantized.onnx` 118.3 MB, лежит в assets (noCompress) |
| Плагины npm | geolocation 8.2.6, bluetooth-le 8.4.0, @e-is/capacitor-bluetooth-serial 8.0.0, local-notifications 8.3.1, filesystem 8.1.6, preferences 8.0.1, clipboard 8.0.1, share 8.0.3, app 8.1.2, app-launcher 8.0.1, background-geolocation 1.3.2 (только для fallback A(iv)) |
| PMTiles | `pmtiles` 4.5.0, тестовый архив `public/tiles/range-test.pmtiles` (87.7 KB) с `range-test.expected.json` |
| ABI | только `arm64-v8a` (`abiFilters`): эмулятор не нужен, а v7a удвоил бы вес .so |

Существование всех Maven-артефактов проверено по Maven Central (HTTP 200 / `maven-metadata.xml`). API `quickjs-kt` и `LlamaBridge` сверены по их `-sources.jar`.

---

## 2. Что лежит в PoC

```
research/mobile-poc/
  index.html, src/main.ts          UI: кнопки чеков, панель агента, Share/Copy results.json
  src/log.ts                       runCheck → {id,status,reason,data,duration_ms}, persist в Filesystem (External + Data)
  src/checks.ts                    2,3,4,5a,5b,6,7,8n,8c,9L(legacy),11
  src/ai.ts                        10a transformers.js (WASM), 10b OrtEmbed (Kotlin) на той же .onnx
  src/agent.ts                     9p/9s/9r/9x (TripAgent), 10c LlmRuntime, 8s SmsHandoff smsto:
  src/native.ts                    TS-фасады локальных плагинов
  scripts/build-agent-bundle.mjs   psp.ts (r4b-quickjs-parity, без копии) → public/agent/core.iife.js + parity-хэш
  scripts/check-offline-bundle.mjs скан dist на URL → offline-bundle-report.json
  scripts/build-apk.ps1            находит JDK 21/SDK, пишет local.properties, sync + assembleDebug, apk-build-report.json
  android/app/src/main/java/kz/remiel/mobilepoc/
    MainActivity.java              registerPlugin(...) × 6
    CellSignalPlugin.kt            чек 6
    BtClassicPlugin.kt             чек 5b (bonded list, BLUETOOTH_CONNECT)
    OrtEmbedPlugin.kt              чек 10b (onnxruntime-android, mean-pool + L2)
    TripAgentService.kt            чек 9 (FGS + QuickJS + GNSS + net + StateStore + SQLite outbox)
    TripAgentPlugin.kt             мост: start/stop/getState/parity + событие agentState
    LlmRuntimePlugin.kt            чек 10c (llamatik: status/load/complete/abort/unload)
    SmsHandoffPlugin.kt            чек 8s (ACTION_SENDTO smsto:)
```

### TripAgentService — как устроен (гейт R4b)

- Запуск из foreground: `TripAgent.start({demo:true})`. Плагин запрашивает `ACCESS_FINE_LOCATION` и, на Android 13+, `POST_NOTIFICATIONS`, затем вызывает `startForegroundService`. В манифесте `foregroundServiceType="location|connectedDevice"`, в runtime передаётся `FOREGROUND_SERVICE_TYPE_LOCATION`. Тип `dataSync` не используется.
- `PARTIAL_WAKE_LOCK` (3 ч), `LocationManager.GPS_PROVIDER` каждые 5 с, без GMS.
- QuickJS создаётся на выделенном потоке `agent-quickjs`: лимит памяти 64 MB, `evaluate(core.iife.js)`. Сразу после этого выполняется parity-вызов из `run.mjs`, хэш сравнивается с `d4c7862e495fc61c`.
- Шаг: `SafeTripCore.step(state, sample)`. Сэмпл собирается из `{t, rsrp (LTE rsrp / NR ssRsrp, UNAVAILABLE→null), net (validated/unvalidated/none по NET_CAPABILITY_VALIDATED), lat, lon, km_to_nocov}`. Шаги запускаются и таймером из эффекта `schedule_sample`, и GNSS-колбэками. Флаг `stepping` не даёт шагам наложиться.
- Эффекты: `enqueue` → строка в SQLite `agent-outbox.db` (WAL); `flush` → помечает строки `flush_req=1` (HTTP-эндпоинта в PoC нет); `schedule_sample` → следующий шаг; `notify` → уведомление на канале `trip-agent-alerts`.
- `demo:true` подаёт синтетическое `km_to_nocov = 3 − 0.05·step`. Примерно через 20 шагов риск «≤ 2 км до no_coverage» срабатывает, и агент проходит ветку checkpoint → flush → notify. Без demo `km_to_nocov = null`: карты покрытия в PoC нет.
- Персистентность: `files/agent/state.json` (tmp + fsync + rename) после каждого шага и `files/agent/status.json` со счётчиками (`steps_screen_off`, `gnss_fixes_screen_off`, `max_step_gap_ms`, `qjs_step_ms_total` и др.). `START_STICKY`: если система перезапустила сервис с `intent == null`, состояние восстанавливается из файла (`restored_by_system`, `state_restored_from_file`).
- WebView при открытии читает `getState()`: status, state и outbox summary берутся из файлов, поэтому работают и после того, как Activity была убита. Панель агента сверху экрана обновляется по событию `agentState`.

---

## 3. Команды

```powershell
# из research/mobile-poc, после установки Temurin 21 и SDK:
powershell -ExecutionPolicy Bypass -File scripts\build-apk.ps1            # сборка
powershell -ExecutionPolicy Bypass -File scripts\build-apk.ps1 -Install   # сборка + adb install -r
```

Вручную то же самое:

```powershell
$env:JAVA_HOME="C:\Program Files\Eclipse Adoptium\jdk-21.<...>-hotspot"; $env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
npm run sync                                   # agent bundle + vite build + offline-check + cap sync
cd android; .\gradlew.bat assembleDebug        # → android\app\build\outputs\apk\debug\app-debug.apk
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

Результаты web-шагов (выполнено 2026-11-28 22:12):

| Шаг | Результат |
|---|---|
| `node scripts/build-agent-bundle.mjs` | `core.iife.js` 4645 B, bundle sha16 `add8d69d93a304b9`, parity в Node `d4c7862e495fc61c` = expected |
| `tsc -p .` | 0 ошибок |
| `vite build` | 1.24 s |
| `check-offline-bundle` | 22 файла, 163.0 MB, 12 URL-строк, **0 вне allowlist** |
| `npx cap sync android` | 0.37 s, найдено 11 npm-плагинов |
| `gradlew help` (JDK 21, без SDK), 2026-11-29 13:28 | **BUILD SUCCESSFUL**, 2m45s вместе со скачиванием wrapper. Все 13 Gradle-проектов конфигурируются с AGP 8.13.0 + KGP 2.4.21. Единственное предупреждение: `w: Deprecated Gradle Version` (KGP 2.4 считает Gradle 8.14.3 устаревшим) |
| `gradlew :app:dependencies --configuration debugRuntimeClasspath` | **BUILD SUCCESSFUL**, 15 s, 0 неразрешённых. `quickjs-kt` 1.0.19, `library-android` 1.10.1, `onnxruntime-android` 1.32.0, `kotlinx-coroutines-android` 1.11.0 (транзитивные 1.6.4 подняты), `kotlin-stdlib` 2.4.21 |
| `gradlew :app:compileDebugKotlin` | **FAILED (ожидаемо)**: `SDK location not found. Define a valid SDK location with an ANDROID_HOME environment variable or by setting the sdk.dir path in your project's local properties file` |
| `gradlew assembleDebug` | **NOT TESTED**: нет Android SDK |

Ожидаемый размер APK — около 210–230 MB: assets около 156 MB, из них модель 118 MB и WASM 27 MB, плюс arm64 .so (llama.cpp ≈ 35 MB, ORT, QuickJS). Это оценка, не измерение.

---

## 4. Статус по чекам

| # | Чек | Статус | Детали |
|---|---|---|---|
| 1 | Debug APK build | **NOT TESTED** (конфигурация и зависимости VERIFIED build-only) | JDK 21 есть (13:25), Android SDK нет; `help` и `dependencies` проходят, компиляция падает на `SDK location not found`. Скрипт `build-apk.ps1` готов и пишет размер и время в `apk-build-report.json` |
| 2 | Offline launch | **VERIFIED build-only** | Статический скан: 0 удалённых URL вне allowlist. CSP `index.html`: `connect-src 'self' https://localhost capacitor: data: blob:`. В runtime (чек 02, автозапуск) Resource Timing и CSP-violations проверяются в авиарежиме |
| 3 | Shared TS core T-001 | **VERIFIED build-only** | `@safetrip/core` подключён как `file:` → symlink на `research/r4-shared-core-poc/packages/core` (без копии); Node: `computeDriveMinutes(T-001) = 120`; vite включил функцию в бандл; на устройстве автозапуск при старте |
| 4 | GPS (`@capacitor/geolocation`) | NOT TESTED | `getCurrentPosition` + watch 10 s |
| 5a | BLE scan | NOT TESTED | `BleClient.requestLEScan` 10 s; в манифесте `BLUETOOTH_SCAN neverForLocation` |
| 5b | BT Classic bonded | NOT TESTED | `BtClassicPlugin.listBonded` (BLUETOOTH_CONNECT на 31+), флаг SPP UUID 0x1101, ELM-эвристика по имени; discovery через `@e-is/capacitor-bluetooth-serial.scan()` |
| 6 | CellSignal | NOT TESTED | Код готов (`TelephonyCallback.SignalStrengthsListener` на 31+, иначе `PhoneStateListener`; UNAVAILABLE → null + `null_fields`) |
| 7 | Storage + restart recovery | NOT TESTED | Preferences + Filesystem JSONL + IndexedDB, автопроверка при каждом запуске (сравнение с прошлой сессией) |
| 8 | Notifications / SMS / clipboard | NOT TESTED | `LocalNotifications` +5 s; **SMS теперь `smsto:` через `SmsHandoffPlugin`** (`ACTION_SENDTO`, `<queries>` для package visibility); clipboard write/read |
| 9 | **TripAgentService (гейт R4b)** | **VERIFIED build-only (логика)** / сервис NOT TESTED | Тот же бандл даёт parity `d4c7862e495fc61c` в Node. Сервис, QuickJS на ARM, работа при выключенном экране и восстановление после kill требуют телефона (§5, шаги 9a–9c) |
| 10a | transformers.js e5-small (WASM) | NOT TESTED | Модель из assets, `env.allowRemoteModels=false`; замеряются load и per-query |
| 10b | Native ORT Embedder | NOT TESTED | Та же .onnx, ids от JS-токенизатора. Критерий: cos(ORT, WASM) > 0.99 |
| 10c | LlmRuntime (llamatik) | NOT TESTED | AAR 1.10.1 разрешается на Maven Central, arm64 .so в AAR есть; компиляция ждёт SDK; tokens/s только на телефоне |
| 11 | PMTiles FileSource(Blob) | NOT TESTED | `range-test.pmtiles` + expected; сравнение `FetchSource` и `FileSource(Blob)` на WebView Range-bug |

После прогона на телефоне эта таблица будет обновлена фактами из `results.json`.

---

## 5. Тест-скрипт для пользователя (телефон, ≈ 25 мин)

Подготовка:
1. На телефоне: Настройки → О телефоне → 7 раз «Номер сборки» → Для разработчиков → **Отладка по USB**. Подключить кабель и разрешить отладку.
2. `adb devices` должен показать устройство со статусом `device`.
3. `powershell -ExecutionPolicy Bypass -File scripts\build-apk.ps1 -Install` (из `research/mobile-poc`).
4. Для 10c (опционально, около 0.4 GB): скачать маленький instruct-GGUF в ChatML-формате, например Qwen2.5-0.5B-Instruct Q4_K_M, затем
   `adb shell mkdir -p /sdcard/Android/data/kz.remiel.mobilepoc/files/models` и
   `adb push qwen2.5-0.5b-instruct-q4_k_m.gguf /sdcard/Android/data/kz.remiel.mobilepoc/files/models/`.
   Папка `files/` появляется после первого запуска приложения.

Прогон:
1. Включить **авиарежим** (Wi-Fi и данные выключены). Запустить «Remiel PoC». Автоматически выполнятся 03 (core), 07 (storage, первый запуск даёт `partial`: «нет предыдущей сессии») и 02 (offline). Разрешения выдавать по запросу.
2. Нажать **▶ Run all non-interactive**: 2, 3, 9p, 4, 5a, 5b, 6, 8c, 11, 10a, 10b, 10c. Для GPS (4) лучше стоять у окна или на улице. Bluetooth включить; если есть ELM327 — спарить заранее.
3. Выключить авиарежим, нажать **6 · Cell listen 30 s** (нужна SIM). Затем **8 · Local notification**: свернуть приложение, уведомление придёт через 5 s. Затем **8 · SMS smsto:**: должно открыться SMS-приложение с номером и текстом. **Не отправлять.**
4. **9a, экран выключен.** Нажать **9 · Start TripAgentService**. В шторке появится «Remiel: контроль поездки». Заблокировать экран на **5 мин**, лучше с телефоном на улице или у окна. Разблокировать и нажать **9 · Agent result**. Ожидается: `steps_while_screen_off`, `gnss_fixes_while_screen_off`, `outbox_rows`, `quickjs_parity_in_service` = true; примерно через 20 шагов в demo-режиме приходит уведомление «Checkpoint sent…».
5. **9b, Activity убита, сервис жив.** При работающем агенте смахнуть приложение из «Недавних», подождать 1 мин, открыть снова. Панель агента должна показать `RUNNING` и растущие `steps`; в логе строка `agent on reopen: running_in_this_process=true`.
6. **9c, kill процесса → START_STICKY** (опционально):
   `adb shell run-as kz.remiel.mobilepoc kill -9 $(adb shell pidof kz.remiel.mobilepoc)`. Через 5–60 s система перезапустит сервис. Открыть приложение и нажать **9 · Agent result**: ожидается `restored_by_system=true`, `state_restored_from_file=true`, новый `pid`.
7. **9d, Doze** (опционально, экран выключен): `adb shell dumpsys deviceidle force-idle`. Через 3 мин выполнить `adb shell dumpsys deviceidle unforce`, затем **9 · Agent result** и сравнить `max_step_gap_ms`.
8. Нажать **9 · Stop TripAgentService**.
9. **7, восстановление после kill:** смахнуть приложение (или `adb shell am force-stop kz.remiel.mobilepoc`) и открыть снова. Чек 07 должен показать `ok`: данные прошлой сессии найдены в Preferences, JSONL и IndexedDB.
10. **Share results.json** (или **Copy**) отправить себе. Либо снять файлы через adb:
    ```
    adb pull /sdcard/Android/data/kz.remiel.mobilepoc/files/remiel-poc/results.json
    adb exec-out run-as kz.remiel.mobilepoc cat files/agent/status.json > agent-status.json
    adb exec-out run-as kz.remiel.mobilepoc cat files/agent/state.json  > agent-state.json
    ```

Если что-то падает: `adb logcat -d | findstr /i "remiel Capacitor quickjs llama AndroidRuntime" > crash.txt`.

---

## 6. Риски, которые закроет только сборка или телефон

| Риск | Чем закрыт / что делать, если упадёт |
|---|---|
| KGP 2.4.21 + AGP 8.13.0 + плагины Capacitor 8 (рассчитаны на KGP 2.2.20) | Плагины объявлены через `kotlin { jvmToolchain(21) }` / `compilerOptions`, без устаревшего `kotlinOptions`. Если не соберётся: вернуть KGP 2.2.20 и добавить в app `kotlin { compilerOptions { freeCompilerArgs.add("-Xskip-metadata-version-check") } }` |
| `overrideLibrary com.llamatik` на API 24–25 | Классы llamatik не трогаются при `SDK_INT < 26` (guard в плагине) |
| Размер APK больше 200 MB | Для side-load и демо не важно. Для продукта модель лучше вынести в Play Asset Delivery (install-time pack): офлайн сохраняется, базовый APK меньше |
| Doze и OEM-убийцы (Xiaomi/Huawei/Samsung) | Wake lock + FGS location + GNSS-колбэки как второй источник тиков. Безопасность всё равно держится на серверном дедлайне (R5 B11) |
| QuickJS на ARM | Стек-лимит QuickJS привязан к потоку, quickjs-kt обновляет stack top под `jsMutex`; каждый runtime в PoC живёт на одном потоке |

---

## 7. Implications for the Android architecture

Предварительно, до прогона на телефоне. Обновлю после.

1. **Вариант A(ii) реализуем без NDK и без форков.** Весь нативный слой — около 1050 строк Kotlin/Java (вместе с CellSignal) в шести плагинах и одном сервисе поверх готовых AAR: quickjs-kt, onnxruntime-android, llamatik. C++ на Windows собирать не нужно.
2. **Один TS-бандл на три рантайма.** `psp.ts` → IIFE (`SafeTripCore`) → Node CLI, V8 WebView и QuickJS в FGS. Parity-хэш даёт регрессионный тест. В продукте на него стоит повесить CI-гейт: `build-agent-bundle.mjs` уже падает при расхождении хэша.
3. **Версионная связка Kotlin.** quickjs-kt тянет Kotlin 2.4.x. Продуктовый `android/` надо сразу фиксировать на KGP 2.4.21 и coroutines 1.11.0 через `variables.gradle`, а не на дефолтах шаблона Capacitor.
4. **minSdk.** llamatik требует 26. Чтобы не держать runtime-guard, продукт можно сразу поднять до `minSdk 26` (Android 8.0). Минус — потеря устройств на Android 7.x, на 2026 год их доля пренебрежима.
5. **Контракт эффектов в PoC подмножественный:** `enqueue`, `flush`, `schedule_sample`, `notify`. Для продукта нужно расширить до R4b §3: `set_sampling`, `arm_checkpoint`, `obd_plan`, `schedule_alarm`, реальный `HttpSender` с `acked_up_to` и бэкап-flush через WorkManager. Интерпретатор остаётся тонким: switch по `kind`.
6. **Fallback A(iv)** (`@capacitor-community/background-geolocation` в WebView) оставлен в PoC кнопками 9L. Если гейт 9 провалится на телефоне, те же замеры (`fixes_while_hidden`, heartbeat gap) дадут данные для честной пометки best-effort.
7. **AI.** Эмбеддинги: WASM (10a) уже работает из assets без сети. ORT-нативный путь (10b) нужен, только если 10a окажется медленным: критерий — более 300 мс на запрос на среднем телефоне. LLM: llamatik подключается как обычная зависимость. Решение «LLM или шаблонный генератор» принимается по tokens/s из 10c, порог около 8 tok/s для 0.5B Q4.

---

## 8. Гейт R4b (2026-11-29 14:00): рекомендация на имеющихся данных

**Рекомендация: продолжать с A(ii) условно; A(iv) держать в том же APK как готовый fallback.**

Что есть на 13:30:
- Gradle-уровень проверен с JDK 21: весь проект конфигурируется (AGP 8.13.0 + KGP 2.4.21 + Gradle 8.14.3), и `debugRuntimeClasspath` разрешается без ошибок. Не хватает только Android SDK для `compile*`.
- Разрешимость зависимостей подтверждена на уровне артефактов (Maven Central), и в них нет NDK-сборки: `quickjs-kt-android` 1.0.19 (arm64 `libquickjs.so` есть в AAR), `library-android` 1.10.1 (arm64 llama.cpp `.so` есть в AAR), `onnxruntime-android` 1.32.0, `kotlinx-coroutines-android` 1.11.0, KGP 2.4.21.
- Kotlin-код сверен с `-sources.jar` по сигнатурам: `QuickJs.create(dispatcher)`, `evaluate<T>(code, filename)`, `memoryLimit`, `LlamaBridge.*`, `GenStream`. Проверка была статической, компилятор не запускался. quickjs-kt сам обновляет stack top под `jsMutex`, поэтому смена потока безопасна.
- Логика агента детерминирована и не зависит от бандлера: rolldown-бандл даёт тот же хэш `d4c7862e495fc61c`, что esbuild-бандл в Node, V8 и QuickJS-WASM (R4b).
- Блокеров, которые требуют сменить архитектуру, не найдено. Обе найденные несовместимости (Kotlin 2.4-метаданные, minSdk 26 у llamatik) решаются конфигурацией.

Что не проверено и решает судьбу A(ii): компиляция (`assembleDebug`) и шаги 9a–9c на телефоне, то есть шаги при выключенном экране, жизнь сервиса после смахивания и `START_STICKY`-восстановление. После установки SDK на это уйдёт около 20 мин: сборка около 5 мин и тест по §5, шаги 4–6.

Критерий отката на A(iv): если на телефоне `steps_while_screen_off = 0` или `max_step_gap_ms > 120000` при выключенном экране, либо сборка quickjs-kt не проходит после fallback-флага из §6 за 30 мин, переходим на A(iv). В A(iv) агент живёт в WebView под FGS (`@capacitor-community/background-geolocation`, кнопки 9L), а Kotlin outbox и HTTP переиспользуются из `TripAgentService`.

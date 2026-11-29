# R4b — Архитектура мобильного приложения (Extended Research MVP)

Автор: research-агент R4b · 2026-11-28 ~23:30 UTC+5 · только исследование, без продуктового кода. Эксперименты лежат в `C:\Users\kwezz\AppData\Local\Temp\claude\research_r4b\`.
Метки: **[V]** — проверено в этой сессии (npm registry, Maven, исходник или README пакета, официальная документация); **[M]** — измерено в моём PoC; **[A]** — предположение, на устройстве не проверялось.

Документ дополняет R4 (`docs/research/R4_mobile_stack.md`). Новые вводные: нужен реальный APK, фоновый PSP, OBD, мониторинг сети и on-device AI. Логика существует только в TS.

---

## 0. TL;DR

- **Рекомендация: A(ii).** TS core + Capacitor 8 + нативные Kotlin-плагины. **PSP-агент работает в foreground service, внутри встроенного QuickJS**, и исполняет тот же TS-бандл, что Node CLI и WebView. Kotlin содержит только I/O и интерпретатор эффектов, правил в нём нет.
- Проверено PoC [M]: один esbuild-бандл ядра в V8 (Node) и в QuickJS даёт **побайтово одинаковый** выход, SHA-256 `d4c7862e495fc61c…`. Шаг PSP в QuickJS занимает **0.054 мс**. Тяжёлый Dijkstra на 20k узлов и 100k рёбер в QuickJS медленнее примерно в 9 раз (574 мс против 63 мс), поэтому тяжёлые алгоритмы в агент не попадают.
- `@capacitor/background-runner` **не подходит** для PSP [V]: это WorkManager с интервалом ≥ 15 мин, бюджетом ~30 с и без сохранения состояния между вызовами. Но внутри у него тот же QuickJS (версия 2025-04-26) [V].
- React Native **не даёт решающего выигрыша**. Фоновый JS там тоже требует FGS, а лучше обстоит дело только с LLM (`llama.rn`). Взамен придётся выбросить PoC и web-UI и собирать C++ на Windows (риск MAX_PATH [V]). Переход не оправдан.
- **Fallback: A(iv).** Агент остаётся в WebView под FGS с `useLegacyBridge` и нативным HTTP/outbox, честно помеченный как best-effort. Гейт решения: 2026-11-29 14:00.

---

## 1. Ключевой вопрос: фоновая работа в Capacitor

Что проверено:
- Capacitor 8.6.3 **сам JS не паузит**. `Bridge.shouldKeepRunning()` по умолчанию `true`, а `pauseTimers()` вызывается только при `KeepRunning=false` [V, `Bridge.java:476`, `MockCordovaWebViewImpl.java:124-135`].
- README `@capacitor-community/background-geolocation` 1.3.2 [V]: JS-колбэк получает точки в фоне. Без `android.useLegacyBridge: true` обновления **останавливаются через 5 мин**, а HTTP из WebView **троттлится через 5 мин** в фоне, поэтому нужен нативный HTTP.
- Если пользователь смахнул задачу или система забрала Activity/renderer, WebView уничтожается, а FGS продолжает жить [A]. **Вывод: WebView нельзя делать владельцем PSP-состояния.**

| Стратегия | Экран выкл. часами | Переживает уничтожение Activity | Логика не дублируется | Pre-loss checkpoint по живым данным | Сложность | Вердикт |
|---|---|---|---|---|---|---|
| (i) Native FGS только для I/O, решения в TS лишь в foreground | да (сбор) | да | да | **нет**: решения «замерзают» до возврата в UI. Обойти можно только порогами, которые TS посчитал заранее | низкая | не выполняет требование PSP |
| **(ii) TS-агент в QuickJS внутри FGS** | да | да | **да**, тот же бандл [M] | да | средняя (~150 строк host-кода) | **выбор** |
| (iii) `@capacitor/background-runner` 3.0.0 (Cap 8; версия 4.0.0 требует Cap ≥ 9-alpha [V]) | нет: ≥ 15 мин, ~30 с на запуск, без состояния [V README] | да | да | нет: при 15-минутном шаге checkpoint опоздает | низкая | только как бэкап для flush, но для этого хватит и WorkManager |
| (iv) JS продолжает жить в WebView под FGS | частично [V README] | **нет** [A] | да | да, пока жив WebView | низкая | fallback |
| (v) Javet V8 / J2V8 в сервисе | да | да | да | да | j2v8 заброшен с 2021 [V]; `javet-v8-android` 6.0.4 (2026-11-22) [V] — тяжёлый [A] | избыточно, PSP-шагу хватает QuickJS |

**Движок для (ii).** Основной — `io.github.dokar3:quickjs-kt` 1.0.19 (Maven, 2026-11-27, Apache-2.0, коммит 2026-11-28, 163★) [V]. AAR весит 1.9 MB, `arm64-v8a/libquickjs.so` — 0.98 MB [V]. Есть корутины, `asyncFunction`, ES-модули и кэш байткода [V README].
Запасных два:
- AAR `android-js-engine-release.aar` из `@capacitor/background-runner` (QuickJS 2025-04-26). Публичные `Runner.createContext`, `Context.execute(String)`, `registerFunction`, `dispatchEvent` я проверил через javap [V]; API не документирован.
- `wang.harlon.quickjs:wrapper-android` 3.2.3 (2025-07) [V].

Ограничения QuickJS:
- нет `Intl` [A], поэтому в коде агента `Intl` запрещён через lint `no-restricted-globals`;
- скорость интерпретатора [M]: в агент идут только FSM, EWMA и тренд, всё лёгкое. Зона поиска считается на сервере (R5 B12).

---

## 2. Сравнение архитектур (1–5, где 5 лучше; «build risk»: 5 = низкий риск)

| Критерий | **A(ii)** TS + Capacitor 8 + Kotlin + QuickJS-агент | **B** TS + React Native 0.88 (New Arch, Hermes) | **C1** Kotlin/Compose UI + TS core в QuickJS | **C2** NativeScript 9.1 |
|---|---|---|---|---|
| Hardware access | 4 (свои плагины + community) | 5 | 5 | 4 (Java API из TS) |
| Background execution | 4 (FGS + QuickJS) | 4 (FGS + Headless JS [V docs]; bridgeless-фикс [V commit]) | 4 (тот же FGS) | 4 [A] |
| BT Classic + BLE | 4 (один нативный `ObdTransport`) | 3 (`ble-plx` 3.5.1 [V]; `bluetooth-classic` год сидит на `1.73.0-rc.17` [V]) | 5 | 3 (`@nativescript-community/ble` 2025-09 [V], SPP нет) |
| Offline maps | 4 (MapLibre GL JS + PMTiles, обход Range из R4) | 4 (`@maplibre/maplibre-react-native` 11.5.1 [V], PMTiles в native ≥ 11.7 [V], в RN-доках не подтверждён [A]) | 5 (MapLibre Native `pmtiles://file://` [V]) | 2 |
| On-device LLM | 3 (свой плагин над готовым AAR, см. §4) | **5** (`llama.rn` 0.12.9, 1080★, prebuilt Android [V]) | 4 | 2 |
| Embeddings | 4 (нативный ORT + токенизатор в TS) | 4 (`onnxruntime-react-native` 1.24.3 [V]) | 4 | 3 |
| Shared-core reuse | **5** (V8 + QuickJS + Node, паритет [M]) | 4 (Hermes ≠ V8, нужен отдельный паритет-тест; UI не переиспользуется) | 4 (всё ядро в QuickJS, assess в ~9 раз медленнее [M]) | 5 |
| Dev speed с AI за ~30 ч | **4** (продолжает `research/mobile-poc`, web-UI остаётся) | 2 (новый проект, React DOM → RN, MapLibre GL JS → RN) | 1 (весь UI на Compose) | 2 (мало примеров у агентов) |
| Build risk (Windows, JDK 21 / SDK 36 / NDK 27) | **4** (C++ не собирается, все AAR готовые) | 2 (template: compileSdk **37**, build-tools 37, NDK 27.1, Gradle 9.4.1 [V]; C++ New Arch и MAX_PATH/Ninja 1.10 [V Expo/Reanimated docs]) | 3 | 3 |
| Testing | 5 (агент тестируется в Node + quickjs-emscripten) | 3 | 3 | 3 |
| APK size | 3 (~15 MB база + ORT + llama [A]) | 2 (RN + Hermes + варианты CPU у llama.rn [A]) | 4 | 3 |
| **Сумма** | **44** | 39 | 42 | 34 |
| **Взвешенная** (×2 shared-core, dev speed, build risk) | **57** | 47 | 50 | 41 |

**Почему не RN.** Фоновая модель там та же: JS в процессе приложения, который держит FGS. Выигрыш есть только в LLM, а LLM по R2 опциональна, и по умолчанию отвечает шаблон. Потери: готовый PoC и web-UI, C++-сборка нативных модулей на Windows и SDK 37. Лицензия `react-native-background-geolocation` (transistorsoft) обязательна для release-сборок [V README].

---

## 3. Компонентная карта рекомендуемого варианта A(ii)

```
┌──────────── WebView (V8 JIT) ────────────┐    ┌──────── TripAgentService (FGS, type=location|connectedDevice) ────────┐
│ React UI · MapLibre GL JS + PMTiles      │    │ QuickJS (quickjs-kt): agent.js  ← тот же packages/core (subset)       │
│ packages/core: assess, ask, sos, ETA,     │    │   agentStep(state, input, now) → {state, effects[]}  (pure)          │
│   counterfactual, ELM327 decode, tokenizer│    │ Kotlin effect interpreter (без правил):                               │
│ команды → TripAgent; рендер agentState    │◄──►│   GnssSource · NetworkSampler · ObdTransport · Outbox(SQLite)        │
└───────────────┬──────────────────────────┘    │   HttpSender · StateStore · Notifier · Clock/Battery · WakeLock      │
                │ Capacitor plugins              └───────────────┬──────────────────────────────────────────────────────┘
   Embedder(ORT) · LlmRuntime · SmsHandoff                       │ backstop: WorkManager OneTime(NetworkType.CONNECTED) → только flush outbox
```

| Слой | TS (бандл) | Kotlin native |
|---|---|---|
| Конкурсная логика: маршрут, 12 факторов, SOS, ask | **всё** (WebView), тот же код, что в CLI | — |
| PSP: FSM, EWMA/тренд RSRP, risk «≤ 2 км до no_coverage», адаптивный период, решение о checkpoint, сборка пакета | **всё** (`agent.js` в QuickJS) | выполняет эффекты |
| ELM327: init (`ATZ/ATE0/ATSP0`), битмаски PID, формулы, DTC | **всё** | байтовый транспорт SPP/BLE |
| Outbox, ретраи, dedup | формат записей, `seq`, политика backoff (эффект `flush`) | SQLite (схема R5 B9), POST пачкой, `acked_up_to` |
| Embeddings / LLM | токенизация, pooling, промпт, валидатор | инференс (ORT / llama.cpp) |

**Правило единственного писателя.** Пока активна поездка, состоянием PSP владеет только агент в сервисе. WebView отправляет команды (`safe_confirm`, `extend`) и отображает события.

### Контракты моста (одинаковый JSON в Capacitor-плагине и в QuickJS host-функциях)

```ts
// Ядро агента (pure, packages/core/psp-agent)
type AgentInput = {kind:'tick'} | {kind:'gnss'; fix:GnssFix} | {kind:'net'; s:NetSample}
  | {kind:'obd_raw'; lines:ObdRaw[]} | {kind:'sync_result'; r:SyncResult} | {kind:'user'; cmd:UserCmd} | {kind:'restored'};
type Effect = {kind:'enqueue'; kindRec:'ping'|'checkpoint'|'event'; payload:object}
  | {kind:'flush'; maxBatch:number} | {kind:'set_sampling'; gnssMs:number; netMs:number}
  | {kind:'arm_checkpoint'; packet:object; triggers:{rsrp_below?:number; km_to_nocov_below?:number}}
  | {kind:'obd_plan'; cmds:string[]; periodMs:number} | {kind:'notify'; id:string; title:string; body:string}
  | {kind:'schedule_tick'; inMs:number} | {kind:'schedule_alarm'; id:string; atWallMs:number};
agentStep(state, input, {wall_ms, mono_ms}) → {state, effects}
```

| Контракт | Native API | Методы и события |
|---|---|---|
| `TripAgent` (plugin) | FGS + quickjs-kt + `START_STICKY` | `start({tripId, plan, config})` (только из foreground), `stop()`, `command(cmd)`, `getState()`; событие `agentState` |
| `GnssSource` (= `BackgroundTracker`) | `LocationManager.GPS_PROVIDER` (без GMS) | `{t, mono_ms, lat, lon, acc_m, speed_mps, bearing, provider}` |
| `NetworkSampler` | `TelephonyCallback.SignalStrengthsListener` (API 31) и опрос `getSignalStrength()` на tick; `NetworkCallback`/`VALIDATED` [V B10] | `{t, rat, rsrp, rsrq, sinr, rssi, level, validated, transport}`, `UNAVAILABLE` → `null` |
| `ObdTransport` | RFCOMM `00001101-…` / GATT UART (FFF0/FFE0) | `open({kind:'spp'\|'ble', address, uuids?})`, `write(ascii)`, `readUntil('>', timeoutMs)`, `close()`, `runPollPlan(plan)` → `obd_raw.jsonl` `{t_ms, cmd, raw}` (формат replay из R5 A5) |
| `Outbox` + `PspSyncWorker` | SQLite WAL + HttpURLConnection + WorkManager-бэкап | `append`, `flush({endpoint, token, maxBatch}) → {sent, acked_up_to, http, rtt_ms}` |
| `arm_checkpoint` | native-триггер | пакет **собран в TS**, native отправляет его сразу по триггеру без ожидания tick. Это оптимизация задержки, а не логика |
| `StateStore` | файл + fsync + rename | `save(json)` после каждого шага, `load()` при рестарте → input `restored` |
| `Notifier` | NotificationManager, inexact `AlarmManager.setAndAllowWhileIdle` | дедлайны check-in |
| `Embedder` | `@cantoo/capacitor-onnx` 3.4.0 (ORT Android 1.25.1, tensor API, pre/post в TS [V README]) или свои ~100 строк над `onnxruntime-android` 1.32.0 [V Maven] | `load({path, threads})`, `run({input_ids, attention_mask}) → Float32Array` |
| `LlmRuntime` | см. §4 | `load({gguf, nCtx, threads})`, `complete({prompt, maxTokens, stop, temperature:0})`, события `llmToken`, `abort()` |
| `SmsHandoff` | `Intent.ACTION_SENDTO smsto:` | `compose({to, body})` |

**Android-детали.**
- Тип FGS: `location|connectedDevice`. Тип `dataSync` **не использовать**: на Android 15 у него лимит 6 ч за 24 ч [V fgs/timeout]. Для `location` нужен `FOREGROUND_SERVICE_LOCATION` [V].
- Ticks запускаются колбэками GNSS и сети. На время активной поездки держать `PARTIAL_WAKE_LOCK`, иначе при выключенном экране Handler может «спать» [A].
- После перезагрузки: `BOOT_COMPLETED` → уведомление «контроль поездки прерван, нажмите для возобновления». Безопасность держится на серверном дедлайне (R5 B11) [A].

---

## 4. On-device AI в A(ii)

| Задача | Основной путь | Запасной | Не брать |
|---|---|---|---|
| Embeddings (e5-small q8, R2) | нативный ORT-плагин, токенизатор transformers.js в WebView | `onnxruntime-web` WASM (уже в `mobile-poc`), однопоточный | — |
| LLM | свой Kotlin-плагин над `com.llamatik:library-android` 1.10.1: готовый llama.cpp, arm64 `.so`, AAR 52 MB [V Maven]; GGUF — тот же файл, что у CLI `node-llama-cpp` [A по API] | LiteRT-LM `litertlm-android` 0.20.0 (Google, AAR 9.9 MB, 2026-11-23 [V]), Gemma-модели | `llama-cpp-capacitor` 0.2.2: собирает llama.cpp из исходников через CMake с зашитым NDK 29 [V build.gradle]; `@capgo/capacitor-llm` (MPL, MediaPipe) |

Таймбокс на LLM — 3 ч. По умолчанию работает шаблонный генератор (R2), и UI явно показывает активный режим.

---

## 5. План, гейты, риски

| Шаг (Kotlin-код только как glue) | Часы [A] |
|---|---|
| `TripAgentService` + quickjs-kt host + StateStore + Outbox + HttpSender + WorkManager-бэкап | 4–5 |
| `GnssSource` + `NetworkSampler` | 2.5 |
| `ObdTransport` SPP + BLE + `runPollPlan` | 3 |
| `Embedder` | 1.5 |
| `LlmRuntime` (таймбокс) | 3 |
| Паритет-тест: `agent.js` в Node `vm` и в `quickjs-emscripten`, равенство SHA (готовый шаблон из PoC) | 0.5 |

**Гейт 2026-11-29 14:00.** Если QuickJS-агент не проходит на телефоне сценарий «экран выключен 20 мин → сеть пропала → вернулась → outbox доставлен», переходим на A(iv). Агент переезжает в WebView, а Outbox, HttpSender и `arm_checkpoint` остаются нативными.

| Риск | Митигация |
|---|---|
| quickjs-kt — небольшой проект (163★) | запасные AAR Ionic или harlon; host-слой спрятан за интерфейсом `JsHost` |
| OEM-убийцы FGS (Xiaomi, Samsung) | запрос на исключение из оптимизации батареи; сервер полагается на дедлайн, а не на пинги |
| RSRQ/SINR приходят `UNAVAILABLE` | `null` + `insufficient_data`; основной предиктор — карта покрытия (R5 B10) |
| Range-баг Capacitor для PMTiles | `FileSource(Blob)` (R4) |
| В QuickJS нет `Intl`, он медленнее V8 | lint на агентский поднабор; тяжёлое — только в WebView или на сервере |

---

## Источники

- Capacitor Background Runner: README пакета 3.0.0 [V]; https://github.com/ionic-team/capacitor-background-runner · https://www.npmjs.com/package/@capacitor/background-runner
- Capacitor 8.6.3, исходники `Bridge.java` и `MockCordovaWebViewImpl.java` (распакованы в `research_r4\pkgs`)
- https://github.com/capacitor-community/background-geolocation (README: `useLegacyBridge`, троттлинг HTTP)
- https://github.com/dokar3/quickjs-kt · https://repo1.maven.org/maven2/io/github/dokar3/quickjs-kt-android/
- https://developer.android.com/develop/background-work/services/fgs/timeout · https://developer.android.com/about/versions/14/changes/fgs-types-required · https://developer.android.com/reference/androidx/work/PeriodicWorkRequest
- https://github.com/mybigday/llama.rn · https://reactnative.dev/docs/next/headless-js-android · https://github.com/facebook/react-native/commit/f3fee67c547ace5e08bc9e119bcb80e0f3454d30
- https://github.com/maplibre/maplibre-react-native · https://maplibre.org/maplibre-native/android/examples/data/PMTiles/
- https://docs.expo.dev/troubleshooting/windows-long-paths/ · https://docs.swmansion.com/react-native-reanimated/docs/guides/building-on-windows
- https://github.com/transistorsoft/react-native-background-geolocation (лицензия на release)
- https://www.npmjs.com/package/@cantoo/capacitor-onnx · https://repo1.maven.org/maven2/com/microsoft/onnxruntime/onnxruntime-android/
- https://repo1.maven.org/maven2/com/llamatik/library-android/ · https://github.com/google-ai-edge/LiteRT-LM · https://www.npmjs.com/package/llama-cpp-capacitor
- `@react-native-community/template` (npm, `react-native` 0.88.1): `android/build.gradle`, `gradle-wrapper.properties` [V]
- PoC [M]: `research_r4b\poc\core\psp.ts`, `run.mjs` (esbuild 0.28.2, quickjs-emscripten 0.32.0, Node 24.16)

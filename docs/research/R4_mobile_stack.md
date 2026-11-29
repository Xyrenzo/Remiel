# R4 — Мобильная разработка и системная архитектура (Phase 0)

Автор: research-агент R4 · дата: 2026-11-28 ~21:40 UTC+5 · статус: исследование + PoC вне репозитория.
Метки: **[V]** = проверено в этой сессии (команда, npm registry, исходник, документация); **[A]** = предположение или знание без проверки здесь.

---

## 0. TL;DR

- Рекомендация: **архитектура A**. Ядро на чистом TypeScript (`packages/core`), Node CLI в Docker, Vite PWA для демо на ноутбуке, Capacitor 8 Android-оболочка как опциональный слой, у которого есть свой go/no-go гейт.
- Общее ядро без дублирования проверено PoC [V]. Один `.ts` модуль запускается Node 24 напрямую (native type stripping, без сборки), собирается esbuild в один файл для Docker и встраивается Vite в web-бандл.
- Android-сборка сейчас **невозможна**. Android SDK отсутствует, а bundled JBR 25 несовместим с Gradle 8.14.3 из шаблона Capacitor (нужен JDK 21 или Gradle ≥ 9.1). Настройка займёт ~45–75 мин при нормальном интернете.
- Бриф прямо разрешает демо на ноутбуке («платформа отдельно не оценивается»). Поэтому APK — бонус, а не критический путь.

---

## 1. Аудит окружения (этот ноутбук)

| Компонент | Состояние | Метка |
|---|---|---|
| Node / npm | v24.16.0 / 11.13.0 | [V] |
| Python / Go | 3.14.5 / go1.26.1 | [V] |
| Java на PATH | Oracle JRE 1.8.0_401, **нет `javac`**, `JAVA_HOME` пуст | [V] |
| Android Studio | `C:\Program Files\Android\Android Studio`, build AI-261.26222.65 (data dir `AndroidStudio2026.1.4`, есть и старый конфиг `2025.3.1`) | [V] |
| Bundled JBR | **JetBrains Runtime 25.0.3** (`jbr\release`) | [V] |
| Android SDK | **Отсутствует.** `ANDROID_HOME` и `ANDROID_SDK_ROOT` не заданы. `options\android.sdk.path.xml` указывает на `C:\Users\kwezz\AppData\Local\Android\Sdk`, а `jdk.table.xml` упоминает платформы API 36.0 и 36.1, но каталога нет: SDK был удалён или не докачан. Других мест нет (`C:\Android`, `~\Android`, Program Files (x86), другие диски) | [V] |
| adb / gradle / kotlinc | отсутствуют | [V] |
| Flutter / Dart | `C:\flutter\bin` есть в PATH, но каталога **нет** | [V] |
| Docker | CLI 29.9.2, context `desktop-linux`. **Daemon не запущен**, WSL-дистрибутивы `docker-desktop` и `Ubuntu` в состоянии Stopped (WSL2) | [V] |
| Диск | C: свободно **37.3 GB**, других дисков нет | [V] |

**Требования Capacitor 8.6.3** (из распакованных `@capacitor/android` и шаблона `@capacitor/cli`) [V]: AGP `8.13.0`, Gradle wrapper `8.14.3`, `compileSdk`/`targetSdk` 36, `minSdk` 24, Java source/target 21.
**Конфликт JDK** [V, docs.gradle.org]: запуск Gradle на Java 25 поддерживается только с Gradle 9.1.0. Gradle 8.14.x на JBR 25 не стартует.

**Что нужно для APK.** Всё ставится в пользовательский каталог, без системной установки:
1. JDK 21: portable-архив Temurin 21 (~190 MB) или выбор «Download JDK 21» в Android Studio → Settings → Gradle JDK. Второй вариант — поднять wrapper до Gradle ≥ 9.1; совместимость с AGP 8.13 не проверена [A].
2. Android SDK: `cmdline-tools` + `platform-tools` + `platforms;android-36` + `build-tools;36.x`, затем `sdkmanager --licenses`. Скачать ~1–1.5 GB, на диске ~3 GB [A].
3. Первая сборка Gradle: дистрибутив (~200 MB) + Maven-зависимости (~0.5–1 GB) [A].
4. Реальный телефон с USB-отладкой. Эмулятор не годится для BT, телефонии и реального GPS, а образ занимает ещё ~2 GB.

Оценка: **45–75 мин** до первого `assembleDebug` при скорости ≥ 50 Mbit/s [A]. Плюс ~10 мин на запуск Docker Desktop и первый `docker pull node:24-slim` (81 MB compressed [V]).

---

## 2. Сравнение целостных архитектур

- **A.** TS shared core + Node CLI (Docker) + React/Vite PWA + Capacitor Android shell с нативными плагинами.
- **B.** Kotlin/JVM core: CLI на JVM в Docker + нативное Android-приложение на Jetpack Compose; ML через ONNX Runtime Java.
- **C.** Python core + CLI + локальный FastAPI + web UI на ноутбуке, телефон только как браузер. Вариант для телефона — Chaquopy.
- **D.** Flutter/Dart: общий Dart-пакет для `dart compile exe` (CLI) и Flutter-приложения.

Оценки 1–5, где 5 — лучше. «Build complexity» и «testing»: 5 — просто.

| Критерий | A TS+Capacitor | B Kotlin native | C Python+laptop | D Flutter |
|---|---|---|---|---|
| Offline | 5 | 5 | 5 | 5 |
| Native device access | 4 (плагины + свой Kotlin-плагин) | 5 | 1 (только браузерные API) | 5 |
| Android background | 3 (WebView засыпает, нужен native FGS-плагин) | 5 | 1 | 4 |
| Bluetooth Classic + BLE | 4 (есть плагины для обоих) | 5 | 1 (Web Bluetooth = только BLE, SPP нет) | 4 |
| Shared-core feasibility | **5 (PoC [V])** | 4 (pure-JVM модуль) | 5 (ноутбук) / 2 (Chaquopy) | 4 |
| Docker compatibility | 5 | 4 | 5 | 4 |
| CPU perf (Dijkstra/Yen на графе региона) | 4 | 5 | 3 | 4 |
| RAM | 4 | 3 (JVM heap) | 3 | 4 |
| Package size | 4 | 4 | 3 | 3 |
| Battery | 3 | 5 | 2 | 4 |
| Скорость разработки с AI-агентами за 38 ч | **5** | 2 | 4 | 2 |
| Сложность сборки на этой машине | 4 (web сейчас 5, APK 3) | 1 (нет SDK, JDK 21, Gradle) | 5 | 1 (нет Flutter и SDK) |
| Сложность тестирования | 5 (`node --test`, браузер) | 3 | 4 | 3 |
| Maintainability | 4 | 4 | 3 | 4 |
| **Сумма** | **59** | 55 | 45 | 51 |

Пояснения:
- **C**: страница с ноутбука по `http://192.168.x.x` открывается на телефоне не в secure context. `navigator.geolocation`, Web Bluetooth и Clipboard там заблокированы [A, стандартное поведение Chrome]. Обойти можно через `adb reverse tcp:5173 tcp:5173` (тогда это `localhost`, а он secure) или через самоподписанный HTTPS. Chaquopy добавляет второй тулчейн и лицензионные вопросы, за 38 ч это неоправданно.
- **B** даёт лучший нативный доступ, но всё упирается в тулчейн, которого нет. Gradle-циклы долгие, а для демо на ноутбуке понадобится эмулятор или Compose Desktop.
- **D**: Flutter не установлен (~1.5 GB + Android SDK). Нативный LLM в Dart доступен только через FFI-обёртки llama.cpp ранней зрелости [A].

**Выбор: A. Fallback: A без Capacitor**, то есть PWA на ноутбуке + Docker CLI. Это полностью закрывает бриф. Второй fallback для телефона: та же PWA через `adb reverse`, но нужен только `platform-tools` (~10 MB).

---

## 3. Маршрут Capacitor — пакеты (npm registry, 2026-11-28) [V]

| Задача | Пакет | Версия | Лицензия | Статус / замечания |
|---|---|---|---|---|
| Runtime | `@capacitor/core`, `/android`, `/cli` | 8.6.3 | MIT | активен (Ionic) |
| Офлайн-карта | `maplibre-gl` + `pmtiles` | 6.20.0 + 4.5.0 | BSD-3 | активны. В `pmtiles` есть `FetchSource`, `FileSource`, `Protocol` [V] |
| Нативная карта | `@capawesome/capacitor-maplibre` | 0.2.4 | MIT | pre-1.0, **не рекомендую** |
| BLE | `@capacitor-community/bluetooth-le` | 8.4.0 | MIT | peer `@capacitor/core>=8`, активен. Альтернатива `@capgo/capacitor-bluetooth-low-energy` 8.2.10 (MPL-2.0) |
| BT Classic SPP (ELM327) | **`@e-is/capacitor-bluetooth-serial`** | 8.0.0 | MIT | форк архивного agro1-плагина. Android-only, Cap 8 (JDK 21, minSdk 24, compileSdk 36), релиз 2026-11-25 [V README] |
| — альтернативы | `capacitor-bluetooth-classic` 0.1.1 (первый релиз 2026-11-15, сырой); `cordova-plugin-bluetooth-serial` 0.4.7 (2023, заброшен) | | MIT / Apache-2.0 | не рекомендую |
| Фоновая геолокация | `@capacitor-community/background-geolocation` | 1.3.2 | MIT | foreground service с уведомлением. Фикс для Android 14 в 1.2.16 (README). `@transistorsoft/...` 9.8.1 — лицензия CUSTOM (коммерческая для release) |
| Геолокация foreground | `@capacitor/geolocation` | 8.2.6 | MIT | |
| Локальные уведомления | `@capacitor/local-notifications` | 8.3.1 | MIT | Android 13+: runtime `POST_NOTIFICATIONS`. Exact alarms на 14+ по умолчанию запрещены, использовать inexact/`allowWhileIdle` [A] |
| SMS handoff | плагин не нужен | — | — | `window.location.href = "sms:+7…?body=" + encodeURIComponent(text)` или `@capacitor/app-launcher` 8.0.1. Capacitor `Bridge.launchIntent` отдаёт чужие схемы в `Intent.ACTION_VIEW` [V, исходник]. Поддержка `?body=` зависит от SMS-приложения (Google Messages — да [A]). Fallback: `@capacitor/share` 8.0.3. `@byteowls/capacitor-sms` 7.0.0 только для Cap 7 |
| Clipboard | `@capacitor/clipboard` | 8.0.1 | MIT | в web — `navigator.clipboard` (нужен secure context) |
| Хранилище | `@capacitor/preferences` 8.0.1 + `@capacitor/filesystem` 8.1.6; `@capacitor-community/sqlite` 8.1.1 | | MIT | для хакатона хватит append-only JSONL-журнала событий через Filesystem. SQLite — только если нужны запросы |
| Экран не гаснет | `@capacitor-community/keep-awake` | 8.0.1 | MIT | дешёвая страховка для демо |
| Сигнал сети | **готового плагина нет** (поиск по npm [V]). `@capgo/capacitor-sim` (MPL) даёт только данные SIM | | | свой плагин, см. ниже |

**Важная находка [V, исходник `WebViewLocalServer.java` 8.6.3].** Локальный сервер Capacitor (`https://localhost`) на `Range` отвечает `206` с правильным заголовком `Content-Range`. Но поток отдаётся **с нулевого байта**: `skip(from)` не вызывается, а размер считается через `InputStream.available()` (int). Поэтому протокол `pmtiles://` поверх ассетов почти наверняка вернёт неправильные байты [A, проверить на устройстве].

Обходы:
- (a) Один раз прочитать файл через `fetch(...).blob()` и передать в `new PMTiles(new FileSource(new File([blob], "m.pmtiles")))` — без range-запросов, со случайным доступом через `Blob.slice`.
- (b) Тайлы каталогом `z/x/y.pbf` в ассетах.
- (c) На ноутбуке использовать обычный статический сервер с поддержкой Range.

Ещё нужно `androidResources { noCompress += ["pmtiles"] }` [A].

**Свой плагин `CellSignal` (Kotlin)** — локальный класс в `android/app/src/main/java/...`, регистрируется через `registerPlugin(...)` в `MainActivity`, npm-пакет не нужен. Примерно 80–120 строк, **1–2 ч** с тестом на реальном телефоне [A].
- `TelephonyManager.getSignalStrength()` (API 28) → `getCellSignalStrengths()` (API 29) → `CellSignalStrengthLte.getRsrp()`, `getRsrq()`, `getRssnr()` (API 26; RSSNR — прокси SINR в dB). Также GSM/WCDMA/NR, потому что в степи часто 2G/3G.
- Подписка на изменения: `TelephonyCallback.SignalStrengthsListener` (API 31).
- `getAllCellInfo()` требует location-permission. Источники расходятся между COARSE и FINE, запрашивать FINE [V search, детали A].
- `CellInfo.UNAVAILABLE` (Integer.MAX_VALUE) превращать в `null`.

**ONNX / transformers.js / wllama в WebView.** `onnxruntime-web` 1.31.1 (MIT), `@huggingface/transformers` 4.3.2 (Apache-2.0) и `@wllama/wllama` 4.0.0 (MIT) существуют [V]. Многопоточный WASM требует `crossOriginIsolated` (COOP/COEP). Локальный сервер Capacitor этих заголовков не ставит: в коде их нет [V], значит будет однопоточный fallback.
- Эмбеддинги малой модели (e5-small q8) в одном потоке: приемлемо, ~0.1–0.3 с на запрос [A].
- LLM 1–2B в WASM на телефоне: ~1–5 tok/s [A]. Для демо это неприемлемо, поэтому шаблонный ответ — основной режим.
- Нативные биндинги llama.cpp (`llama-cpp-capacitor` 0.1.5, `@cantoo/capacitor-llama` 0.1.6) на стадии 0.x, рискованно.

---

## 4. Маршрут Kotlin-native (для справки)

- **MapLibre Native Android**: PMTiles поддерживается с 11.7.0 через `pmtiles://file://<абсолютный путь>`. `pmtiles://asset://` **не поддерживается** (`AssetManagerFileSource` без byte-range), поэтому при первом запуске нужно копировать файл в `filesDir` [V, maplibre.org]. Офлайн-регионы из PMTiles не создаются.
- **Bluetooth**: SPP через `createRfcommSocketToServiceRecord(00001101-0000-1000-8000-00805F9B34FB)`, BLE через `BluetoothLeScanner` + `BluetoothGatt`. На Android 12+ нужны `BLUETOOTH_SCAN` (`neverForLocation`) и `BLUETOOTH_CONNECT` [A, документация Android].
- **Геолокация**: `FusedLocationProviderClient` требует Google Play Services. `LocationManager.GPS_PROVIDER` работает без GMS. Foreground service `foregroundServiceType="location"`; на Android 14 ещё `FOREGROUND_SERVICE_LOCATION` и выданное location-разрешение до `startForeground` [A + V search].
- **CLI из того же ядра**: модуль `core` на pure JVM → fat-jar. Образ `eclipse-temurin:21-jre` занимает 121.8 MB compressed [V Docker Hub], через jlink можно ужать до ~60 MB [A]. JVM стартует за ~0.3–0.8 с, для батча это нормально [A]. Jar ONNX Runtime Java весит ~50–100 MB [A].
- **Вывод**: технически лучший вариант, но за 38 ч на машине без тулчейна это риск №1.

---

## 5. PoC: общее ядро без дублирования [V]

Каталог: `C:\Users\kwezz\AppData\Local\Temp\claude\research_r4\poc\`

```
package.json            # "workspaces": ["packages/*","apps/*"], "type":"module"
tsconfig.json           # strict, NodeNext, erasableSyntaxOnly, allowImportingTsExtensions, noEmit
packages/core/          # @safetrip/core, "exports": {".": "./src/index.ts"}
  src/index.ts          # computeDriveMinutes(edges) — чистая функция
  src/index.test.ts     # node:test, T-001: 60 км асфальт + 30 км грунт = 120 мин
apps/cli/src/main.ts    # import { computeDriveMinutes } from "@safetrip/core"
apps/web/               # Vite 8.4.0, index.html + src/main.ts (тот же импорт)
```

Результаты:

| Шаг | Результат |
|---|---|
| `node --test packages/core/src/*.test.ts` | pass 1 / fail 0 |
| `node apps/cli/src/main.ts` | `{"trip_id":"T-001","drive_minutes":120}`. Node 24 сам снимает типы и с workspace-симлинком, **tsx не нужен** |
| `esbuild --bundle --platform=node` | один файл `safetrip.mjs`, 506 байт, ядро встроено |
| `vite build apps/web` | 0.95 kB JS, функция ядра встроена |
| `tsc` 7.0.2 | 0 ошибок (с `types:["node"]`) |

Ограничение: в ядре допустим только erasable TS (без `enum`, `namespace`, parameter properties). Это гарантирует `erasableSyntaxOnly`. Для `packages/core` стоит задать `lib: ["ES2023"]` без DOM и `types: []`, а `no-restricted-imports` должен запрещать `node:*`. Так ядро физически не сможет зависеть от платформы.

Предлагаемая структура репозитория:
- `packages/core`: graph, routing, risk rules, SOS text, KB retrieval, ask pipeline с интерфейсом `Generator`.
- `apps/cli`: fs, JSONL, адаптер LLM.
- `apps/web`: UI, PWA через `vite-plugin-pwa` 2.0.0 (peer `vite ^8` [V]), Capacitor-адаптеры.
- `apps/web/android`: генерирует `cap add android`.

LLM подключается как адаптер за интерфейсом `Generator`. По умолчанию работает `TemplateGenerator`, тогда выходы CLI и приложения детерминированно совпадают. В CLI можно использовать `node-llama-cpp` 3.22.4 (MIT), в web — шаблоны, wllama или локальный сервер ноутбука.

---

## 6. Docker

- **База**: `node:24-slim`, Debian glibc, 81.1 MB compressed для amd64 [V Docker Hub, 2026-11-24]. `gcr.io/distroless/nodejs24-debian13` существует [V], образ меньше, но без shell, и отлаживать его жюри будет труднее. Alpine (musl) не брать: у нативных аддонов llama.cpp нужен glibc [A].
- **Многоэтапная сборка**: на этапе builder выполнить `npm ci` по lockfile, собрать esbuild-бандл и оставить в `node_modules` только нативные зависимости (`node-llama-cpp` + prebuilt linux-x64). Runtime получает бандл и `/opt/safetrip/data` (модели, индексы, граф, KB). Всё запекается при `docker build` или монтируется `-v`. В runtime никаких скачиваний: `allowRemoteModels=false`, пути только локальные, проверка SHA-256 в Makefile.
- **Entrypoint**: `ENTRYPOINT ["safetrip"]`. CLI должен игнорировать первый аргумент, если это `safetrip`; тогда работают и `docker run img assess …`, и `docker run img safetrip assess …`.
- **Размер**: база ~230 MB в распакованном виде [A] + код < 10 MB + нативный llama ~30–60 MB [A] + данные 1–3 GB, в основном LLM Q4 1–2B (~1–1.3 GB). Карты (PMTiles) CLI-образу **не нужны**. Лимит брифа — 4·10⁹ байт на данные.
- **Тест**:

```
docker run --rm --network none --cpus 4 --memory 8g --memory-swap 8g \
  -v "$PWD/data:/data" safetrip:latest assess --trips /data/trips.jsonl --out /data/assess.jsonl
```

Обернуть в `time` и разделить на число записей: ≤ 5 с на поездку для assess, ≤ 15 с на вопрос для ask. Параллельно `docker stats` для пикового RSS. Добавить `--read-only --tmpfs /tmp`, чтобы поймать скрытые записи. Цель Makefile: `make docker-offline-test`.
- **Windows-ловушки**: CRLF в shell-скриптах (нужен `.gitattributes` с `* text=auto eol=lf`), Docker Desktop нужно запустить вручную.

---

## 7. Рекомендация и план гейтов

1. **Гейт 1 (критический путь)**: `packages/core` + `apps/cli` + Docker green на T-001 с `--network none`.
2. **Гейт 2**: PWA на ноутбуке в режиме полёта. MapLibre + PMTiles через локальный статический сервер, SOS, вопрос к ассистенту.
3. **Гейт 3, timebox 75 мин, параллельно** (с разрешения пользователя): JDK 21 + Android SDK в пользовательский каталог, `npx cap add android`, `assembleDebug`, установка на телефон. Если к **2026-11-29 18:00** APK не работает, отказаться от него.
4. **Stretch, по убыванию ценности/риска**: геолокация + local notifications + SMS handoff + keep-awake → плагин `CellSignal` → ELM327 (BLE или SPP по модели адаптера) → фоновая геолокация. Native Network Intelligence и PSP-сервер — только после всего остального.

---

## 8. Риски

| # | Риск | Вероятность / влияние | Митигация |
|---|---|---|---|
| 1 | Нет Android SDK; JBR 25 ≠ Gradle 8.14.3 | высокая / средняя | JDK 21 для Gradle; жёсткий timebox; PWA-fallback |
| 2 | Range в локальном сервере Capacitor ломает `pmtiles://` | высокая [V код] / средняя | `FileSource` из Blob или тайлы каталогом |
| 3 | WebView засыпает в фоне, JS-таймеры останавливаются | высокая / средняя | нативный FGS-плагин, keep-awake на демо, журнал событий |
| 4 | Android 13/14: разрешения на уведомления, FGS type, exact alarms | средняя / средняя | проверить manifest merge, inexact-уведомления |
| 5 | Клоны ELM327 бывают Classic или BLE, нужен реальный адаптер и машина | высокая / низкая (опционально) | Replay Provider как основной путь демо |
| 6 | RSRP/RSRQ/SINR недоступны (`UNAVAILABLE`, 2G/3G, нет разрешения) | средняя / низкая | `null` + `insufficient_data`, ping-проба доступности |
| 7 | LLM медленный: WASM на телефоне; лимит 15 с/вопрос в CLI | средняя / высокая | шаблонный Generator по умолчанию, малая модель, ограничение токенов |
| 8 | Docker daemon выключен; сборка образа требует интернета | средняя / высокая | собрать образ рано, закрепить версии, `npm ci` по lockfile |
| 9 | TypeScript 7.0 (нативный компилятор) молод | низкая | в PoC работает; fallback на TS 5.x |

---

## 9. Открытые вопросы пользователю

1. Есть ли Android-телефон для тестов? Модель и версия Android: RSRP нужен API ≥ 26, `getCellSignalStrengths` — API ≥ 29. Есть ли USB-кабель и включена ли отладка?
2. Нужен ли **реальный APK** на демо, или достаточно PWA на ноутбуке (бриф это разрешает)?
3. Есть ли физический ELM327? Какая модель (Classic SPP или BLE) и есть ли машина для теста?
4. Можно ли поставить Android SDK (~3 GB) и portable JDK 21 в пользовательский каталог и запустить Docker Desktop?
5. iOS точно не нужен? (Предполагаю, что нет.)
6. Какая скорость интернета? От неё зависят SDK, образ и скачивание моделей.

---

### Источники

- [Gradle compatibility matrix](https://docs.gradle.org/current/userguide/compatibility.html), [Gradle 9.1.0 release notes](https://docs.gradle.org/9.1.0/release-notes.html)
- [MapLibre Native Android — PMTiles](https://maplibre.org/maplibre-native/android/examples/data/PMTiles/)
- [capacitor-community/background-geolocation](https://www.github.com/capacitor-community/background-geolocation)
- [CellSignalStrengthLte (Android reference)](https://developer.android.com/reference/android/telephony/CellSignalStrengthLte)
- [ONNX Runtime Web build/env docs](https://onnxruntime.ai/docs/build/web.html), [@cantoo/capacitor-onnx](https://socket.dev/npm/package/@cantoo/capacitor-onnx)
- npm registry (`npm view` / `npm search`, 2026-11-28); Docker Hub API (`node:24-slim`, `eclipse-temurin:21-jre`); исходники `@capacitor/android@8.6.3` и `@capacitor/cli@8.6.3` (локально распакованы в `research_r4\pkgs`)

# Phase 0 Report — Remiel (Extended Research MVP)

Версия 2026-11-28 ~22:30 UTC+5. Дедлайн 2026-11-30 12:00, то есть осталось около 37.5 ч.
Статус: **исследования завершены**, кроме MOB-PoC, OBD-PoC и BMSSP: они продолжаются как изолированные PoC и параллельный поток. **Ждём утверждения плана**, продуктовая реализация не начата.

## 1. Результаты исследований

| ID | Тема | Главный результат | Документ |
|---|---|---|---|
| R1 | Геоданные и KB | Пин Geofabrik `kazakhstan-261127.osm.pbf` (SHA-256 закреплён, файл в `.cache/`). Регион rel 215686 (`KZ-47`). У 79% дорог нет `surface`, `4wd_only` нет совсем, поэтому нужна таблица вывода с `surface_conf`. Сора как тега нет: эвристика + ручные полигоны. Обрывы хорошо покрыты (1109 км). POI: заправки 89, ~150 НП, культовые 62, вода 36; постов ДЧС в OSM нет. **ЮНЕСКО подтверждено** (48 COM 8B.20). **Официальных правил посещения мечетей не найдено**, поэтому `rules=null` и честный отказ. Покрытие: OpenCelliD (CC BY-SA, нужен токен). Тайлы региона: 13–27 МБ | `docs/research/R1_geodata.md`, `research/r1-geodata/` |
| R2 | Офлайн-AI | `bge-m3` нашёл верную запись в 20/20 (kk 8/8) [M], подходит для Docker. `e5-small` 15/20, 118 МБ, подходит для телефона. Qwen3-1.7B на kk даёт бессмыслицу и выдумки (−2) [M]. Порог похожести не решает, когда отказывать: отказ делается по наличию поля. Язык по правилам 23/23 [M]. 8B-модели для kk (KazLLM, Sherkala) не проходят по лицензии NC и по бюджету | `docs/research/R2_offline_ai.md`, `research/r2-offline-ai/` |
| R3 | Маршрутизация | reverse Dijkstra + жадный лексикографический проход **доказан**. 3 × 40 000 графов дают 0 расхождений; мутация порядка ID ловится (918). 2.7 мс на маршрут на 49k/119k под нагрузкой. Fixed-point нано-км. Ordinal-порядок ID. Режим Connected решается на расширенном состоянии | `docs/research/R3_routing_bmssp.md`, `research/r3-routing/` (README, results, run_all.sh) |
| R4 | Стек | TS shared core проверен PoC (Node и Vite из одного `.ts`). Capacitor 8.6.3: AGP 8.13 / Gradle 8.14.3 / Java 21 / SDK 36. Плагины BLE, SPP, геолокации и уведомлений существуют. Range-баг Capacitor для PMTiles обходится через `FileSource` | `docs/research/R4_mobile_stack.md`, `research/r4-shared-core-poc/` |
| R4b | Мобильная архитектура | **A(ii): Capacitor + Kotlin-плагины + TS-агент в QuickJS внутри foreground service**: тот же бандл, паритет V8 и QuickJS побайтовый [M], шаг 0.054 мс. React Native не даёт решающего выигрыша (57 против 47). LLM через готовый AAR `com.llamatik:library-android` (без сборки NDK) | `docs/research/R4b_mobile_architecture.md`, `research/r4b-quickjs-parity/` |
| R5 | ELM327 + PSP | Процедура определения транспорта; init и разбор ответов; формулы PID; allow-list (запрещены 04, 08, UDS-запись); три FSM, 19 переходов, 8 инвариантов, 10 сценариев отказа; фон Android: FGS обязателен, WorkManager ≥ 15 мин | `docs/research/R5_vehicle_psp.md` |
| R6 | Mobile PoC | _идёт_: Capacitor-проект создан; есть `CellSignalPlugin.kt`, e5-small в ассетах, тест PMTiles Range. Сборка ждёт SDK и JDK 21 | `research/mobile-poc/`, `docs/research/R6_mobile_poc.md` |
| R7 | BMSSP | _идёт_ (перезапущен после лимита): реализация, дифф-тест, бенчмарки; финал к 29.11 16:00 | `research/bmssp/`, `docs/research/R7_bmssp.md` |
| — | OBD-probe | **готово, проверено оркестратором**: `npm test` 61/61; `--simulate` проходит end-to-end, replay self-check OK; запрещённые команды отклоняются до записи в порт (тест на реальном session-коде). Ограничение: ноутбучный probe работает только с Classic (COM); BLE проверяется на телефоне. **Ждёт живого теста на автомобиле** | `research/obd-probe/` (README, PROGRESS), `docs/hardware_test_plan.md` |

## 2. Рекомендуемый стек

| Слой | Выбор |
|---|---|
| Общий core | **TypeScript** (Node 24 исполняет `.ts` напрямую), fixed-point арифметика, vitest + fast-check, JSON Schema + ajv |
| CLI | Node 24 в `node:24-bookworm-slim`; бинарь `safetrip` (алиас `remiel`); модели и данные запекаются при `docker build` |
| Android | **Capacitor 8.6.3** + Kotlin-плагины (`CellSignal`, `ObdTransport` SPP/BLE, `TripAgentService` + QuickJS, `Outbox` SQLite, `Embedder` ORT, `LlmRuntime` llamatik); React + Vite + MapLibre GL JS + PMTiles |
| AI | Docker: `bge-m3` q8 + onnxruntime-node, node-llama-cpp. Телефон: `e5-small` q8 (ORT Android или WASM), llama.cpp (llamatik). Основной путь — шаблоны; LLM за валидатором |
| PSP-сервер | Node + `node:sqlite` (WAL), FSM из общего пакета |
| Данные | Python build-time (pyosmium, shapely, pyproj) → GeoJSON; правила только в TS |

## 3. Архитектура

- **Общий core:** `docs/architecture.md` §2–3. Пакеты `contracts ← core ← ai ← apps`, `predict` и `vehicle` отдельно; core от расширений не зависит (ADR-011).
- **Android:** `docs/architecture.md` §5 + ADR-002, ADR-012. WebView (UI + core + ai + vehicle protocol) ⇄ плагины; в FGS работает QuickJS-агент (FSM, EWMA, checkpoint), Kotlin исполняет эффекты.
- **Local AI:** §4 + ADR-006. Язык, skeleton-нормализация, газеттир, интент (лексикон → kNN → constrained LLM), calc-инструменты, поле KB, hybrid при неопределённости, evidence validation, шаблон или отказ, опционально LLM-перефразирование за валидатором.
- **PSP:** `docs/predictive_sos_protocol.md` + ADR-008. Регистрация → ACK → пинги по плану → watchdog по серверным часам → неподтверждённая тревога + зона поиска → восстановление → подтверждение PIN.

## 4. Аппаратная интеграция

1. **ELM327:** определить транспорт по `docs/hardware_test_plan.md`. Classic проверяется на ноутбуке через COM-порт `probe.ts`, BLE — через телефон. Затем живое чтение allow-list PID на припаркованном автомобиле, запись transcript (он же replay-файл). В APK: `ObdTransport` (SPP или BLE) → TS-протокол → `RealObdProvider`. Replay и Manual остаются резервом и тестовой базой.
2. **Телефон:** PoC APK проверяет GPS, BLE и Classic, метрики сети, авиарежим, фон с выключенным экраном (QuickJS-гейт), уведомления, SMS, восстановление после убийства процесса и on-device AI.
3. **Полевой тест** (29.11 18:00–21:00): автомобиль + ELM327 + телефон; PSP end-to-end с потерей и восстановлением связи.

## 5. BMSSP

Отдельный поток S3 (ADR-007, `research/bmssp/`): статья → обзор реализаций и лицензий → реализация на TS → дифф-тест с Dijkstra (точное равенство dist) → бенчмарки SSSP и bounded на road-like и random sparse графах (плотность 2–16, n от 10^3 до 10^6) с медианой и IQR, peak RSS, отдельной стоимостью предобработки → применимость к зоне достижимости (15–120 мин) → ограничения. После дифф-тестов алгоритм интегрируется за флагом `routing.backend`. Конкурсный путь от него не зависит.

## 6. Граф зависимостей, критический путь, агенты, бюджеты

- Граф: `docs/dependency_graph.md`. Потоки, агенты, deliverables, критерии и бюджеты: `docs/implementation_plan.md` §2 (14 потоков S0–S13).
- **Критический путь:** окружение пользователя → MOB-PoC → ANDROID-плагины + UI → I2 (29.11 18:00, всё в APK) → полевой тест → I3 (30.11 01:00, freeze) → независимая проверка → release → видео → сдача 11:00. У конкурсного пути (core → CLI → Docker → I1 10:00 → eval) около 8 ч запаса, и при конфликте за ресурсы он идёт первым.

## 7. Критические риски

| Риск | Score | Ответ |
|---|---|---|
| **Лимит API** (RK-22): 4 агента упали на лимите в 21:50 | 25 | агенты пишут `PROGRESS.md` и продолжают; **распределение по моделям и провайдерам — решение пользователя (вопрос 1)** |
| Интеграция Android-потоков к I2 (RK-01) | 20 | контракты, моки, I1 со скелетом APK |
| Формат входов жюри (RK-02) | 20 | tolerant reader, вопросы организаторам |
| Транспорт ELM327 (RK-04), проверка KB (RK-03), kk-качество (RK-12), нагрузка на пользователя (RK-20) | 16 | ранние тесты, партии на проверку, окна времени |

Полный реестр: `docs/risk_register.md`.

## 8. Ваше окружение

Отправлено отдельным сообщением: JDK 21 (Temurin), SDK Platform 36, Build-Tools 35.0.0, Command-line Tools, Platform-Tools; NDK и CMake не обязательны; переменные `JAVA_HOME` и `ANDROID_HOME`; Docker Desktop запущен; телефон с USB-отладкой. Проверка: `java -version`, `sdkmanager --list_installed`, `adb devices`, `docker info`.

## 9. Финальная интеграция и сдача

I1 29.11 10:00 → I2 18:00 → полевой тест 18:00–21:00 → I3 30.11 01:00 (feature freeze) → 01:00–05:00 независимая проверка (`make ci`, Docker `--network none --cpus 4 --memory 8g` на val, тайминги, ревью, аудит compliance) → 05:00–09:00 release (пакет + SHA-256 + публикация, release APK, README, SUBMISSION, THIRD_PARTY, презентация; видео 06:00–09:00) → 10:00 code freeze → **11:00 сдача**. Чек-лист: `docs/release_checklist.md`.

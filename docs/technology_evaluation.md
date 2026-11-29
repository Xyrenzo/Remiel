# Technology Evaluation

Исследования Phase 0: `docs/research/R1…R5`. Метки: **[M]** измерено нами, **[V]** проверено по источнику, **[A]** допущение.

## 1. Целостные архитектуры (R4 §2)

| Критерий (1–5) | A: TS core + Node CLI + PWA + Capacitor | B: Kotlin/JVM + Compose | C: Python + laptop web | D: Flutter/Dart |
|---|---|---|---|---|
| Offline | 5 | 5 | 5 | 5 |
| Native device access | 4 | 5 | 1 | 5 |
| Android background | 3 | 5 | 1 | 4 |
| Bluetooth Classic + BLE | 4 | 5 | 1 | 4 |
| Shared core | **5 [M] PoC** | 4 | 5 / 2 (Chaquopy) | 4 |
| Docker | 5 | 4 | 5 | 4 |
| CPU perf | 4 ([M] 2.4 мс/маршрут) | 5 | 3 | 4 |
| RAM | 4 | 3 | 3 | 4 |
| Package size | 4 | 4 | 3 | 3 |
| Battery | 3 | 5 | 2 | 4 |
| Dev speed за 38 ч | **5** | 2 | 4 | 2 |
| Build complexity на этой машине | 4 | 1 (нет SDK, JDK 21) | 5 | 1 (нет Flutter) |
| Testing | 5 | 3 | 4 | 3 |
| Maintainability | 4 | 4 | 3 | 4 |
| **Итого** | **59** | 55 | 45 | 51 |

**Решение: A** (ADR-001). Вариант B технически сильнее на устройстве, но требует тулчейна, которого нет, и вдвое медленнее в разработке. Вариант C отпадает, потому что телефон, открывший страницу ноутбука по LAN, не получает геолокацию, Bluetooth и буфер обмена (не secure context).

## 2. Компоненты

| Слой | Кандидаты | Выбор | Обоснование |
|---|---|---|---|
| Язык core | Kotlin, Rust, C++, Python, TS | **TypeScript** (Node 24 запускает `.ts` напрямую) | один код для CLI и WebView [M] |
| Роутинг | Dijkstra, bidirectional, A*, BMSSP | **reverse Dijkstra + жадный лексикографический проход** | доказан, 0 расхождений на 120k графов [M]; BMSSP медленнее на практике [V] (ADR-003, ADR-007) |
| Числа | float, BigInt, decimal.js, fixed-point | **fixed-point нано-км в Float64** | точно до 2^53, без BigInt [M] (ADR-004) |
| Восход и закат | suncalc, NOAA-реализация | **NOAA, своя реализация (~80 строк)** или suncalc (MIT) | без зависимостей, метод для README |
| Схемы | ajv, zod | **JSON Schema (draft 2020-12) + ajv** | ТЗ требует JSON-схемы |
| Тесты | vitest, node:test; fast-check | **vitest + fast-check** | property-тесты |
| UI | React, Svelte, Vue | **React + Vite** | знакомо агентам, PoC [M] |
| Карта | MapLibre GL JS + PMTiles, Mapsforge, MapLibre Native | **MapLibre GL JS + PMTiles**; fallback — рендер `roads.geojson` без подложки | офлайн; для APK обход Range-бага через `FileSource` [V] |
| Мобильная оболочка | Capacitor 8, Cordova, нативный | **Capacitor 8 + нативные Kotlin-плагины** (APK обязателен, ADR-002; подтверждение по R4b и MOB-PoC) | плагины BLE, SPP, геолокации и уведомлений существуют [V] |
| Хранилище в приложении | IndexedDB, SQLite (`@capacitor-community/sqlite`) | **нативная SQLite** (outbox, телеметрия, журнал: общий для FGS и JS) + IndexedDB и Preferences (UI, SOS, контрольное время) | очередь должна жить вне WebView |
| PSP-сервер | Go, Rust, Python, Kotlin, Node | **Node + `node:sqlite`** | общие FSM и роутер (ADR-008) |
| Docker | `node:24-slim`, distroless | **`node:24-slim`** (81 МБ, multi-arch) | [V] R4 §6 |
| AI runtime | transformers.js, onnxruntime, node-llama-cpp, llama.cpp JNI | **onnxruntime-node + node-llama-cpp (CLI); ORT Android + llama.cpp JNI (APK)** | §3, ADR-006 |
| Подготовка данных | Python (osmium, shapely), TS (turf) | **Python build-time** (pyosmium, shapely, pyproj) | только данные, без правил (ADR-009) |

## 3. Офлайн-AI (R2, измерено на этой машине, Node 24, 4 потока; PoC маленький: 14 пассажей, 20 вопросов)

| Эмбеддер | Размер (q8) | Top-1 всего | Top-1 kk | Загрузка | Запрос | RSS | Решение |
|---|---|---|---|---|---|---|---|
| `Xenova/bge-m3` | 570 МБ | **20/20** [M] | **8/8** [M] | 2.0–2.7 с | 22–51 мс | ~1.3 ГБ | **Docker CLI** |
| `Xenova/multilingual-e5-small` | 118 МБ | 15/20 [M] | 4/8 (top-3 7/8) | 0.8–1.5 с | 3.6–5.6 мс | ~570 МБ | **Android и PWA** |
| `paraphrase-multilingual-MiniLM-L12-v2` | ~118 МБ | — | top-3 4/8 [M] | — | — | — | отклонён (kk нет в обучении [A]) |

| LLM (GGUF Q4_K_M) | Размер | Лицензия | Результат | Статус |
|---|---|---|---|---|
| Qwen3-1.7B | 1.1 ГБ | Apache-2.0 | 12–25 tok/s, пик 2.29 ГБ, TTFT 1.3–3.3 с [M]; **kk бессмыслица и выдумка (−2), en инвертировал правило** [M] | кандидат только для en/ru за валидатором и для constrained-классификации |
| Qwen3-4B-Instruct-2507 | 2.5 ГБ | Apache-2.0 | не измерена | кандидат ablation |
| Gemma 3 1B / 4B | 0.8 / 2.5 ГБ | Gemma ToU | не измерены | кандидаты ablation |
| KazLLM-8B, Sherkala-8B | ~4.9 ГБ | **NC** | не входят в бюджет 4 ГБ и в 15 с; лицензия NC | отклонены |

Прочее: BM25 своя реализация (около 25 строк, полный контроль токенизации); skeleton-транслит сводит Бозжыра, Бозжира, Bozzhyra и Bozjyra к одному ключу [M]; язык определяется по правилам (23/23 [M]); отказ решается по наличию нужного поля, а не по косинусу (порог похожести не отделяет вопросы без ответа [M]). Runtime: transformers.js + onnxruntime-node (офлайн [M]), node-llama-cpp 3.22 (prebuilt linux-x64 и arm64). На Android: ORT Android и llama.cpp JNI (проверяет MOB-PoC). Архитектура: ADR-006.

## 4. Геоданные (R1)

| Вопрос | Вывод |
|---|---|
| Источник OSM | Geofabrik, датированный снимок `kazakhstan-261127.osm.pbf` (SHA-256 закреплён); Overpass перегружен, для сборки не годится [V] |
| Граница | rel 215686, `ISO3166-2=KZ-47` (не `KZ-MAN`) [V] |
| Дороги | 27 107 км; у 79% нет `surface`; на 13 440 км треков `surface` есть у 11%, `tracktype` у 14%; `4wd_only` нет совсем [V] |
| Сор | `natural=salt_flat` отсутствует; Тұзбайыр = `water+salt=yes` (Каспий исключить); нужны ручные полигоны [V] |
| Обрывы | 396 ways, 1109 км, хорошее покрытие [V] |
| Связь | OpenCelliD (CC BY-SA 4.0, нужен бесплатный токен); MLS закрыт; карты операторов не открыты [V] |
| POI | заправки 89, ~150 НП, культовые 62, вода 36; посты ДЧС в OSM отсутствуют (253 `emergency` — гидранты) [V] |
| ЮНЕСКО | «Rock Mosques and Associated Sacred Sites of Mangystau», 48 COM 8B.20 [V] |
| Правила посещения | официальных правил для подземных мечетей не найдено, только туроператоры [V], поэтому `rules=null` и помощник честно отказывает |
| Тайлы | Protomaps: регион до z14 ≈ 13 МБ, до z15 ≈ 27 МБ [V dry-run] |
| DEM и Sentinel | 30 м не разрешают порог 30 м, не используются |

Инструменты сборки: Python (pyosmium, shapely, pyproj) только на этапе подготовки (ADR-009).

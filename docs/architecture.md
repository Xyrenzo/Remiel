# Architecture — Remiel

Статус: **PROPOSED** (Phase 0, Extended Research MVP). Стек: `docs/technology_evaluation.md`, решения: `docs/adr/`. Выбор мобильной оболочки (Capacitor против React Native) подтверждается результатами R4b и MOB-PoC.

## 1. Принципы

1. **Один TS core.** Конкурсная логика (маршрут, время, топливо, связь, 12 факторов, уровень, меры, SOS, ответы помощника) написана один раз. Её используют CLI (Node, Docker), Android-приложение (WebView) и PSP-сервер.
2. **Детерминизм.** Core — чистые функции `(input, graph, data, config, now) → output`. Часы и случайность передаются через DI.
3. **Точная арифметика на порогах** (ADR-004). **Трёхзначная логика факторов** (ADR-005).
4. **Kotlin только для I/O.** Нативный слой даёт сенсоры, транспорты, фоновый сервис и тяжёлый inference. Решения принимает TS-код, нативный слой их исполняет. Решающая логика в Kotlin не дублируется.
5. **Изоляция экспериментов.** Feature flags (`config/features.json`, переменная окружения `REMIEL_FEATURES`). BMSSP, LLM, PSP, OBD, Network и Prediction не могут изменить выходы `safetrip assess` / `ask`. Это доказывает тест `isolation`: прогон с любым набором флагов даёт байт-в-байт тот же конкурсный выход.
6. **Честная неопределённость.** UNKNOWN не означает «безопасно», прогноз не равен позиции, а отсутствие связи не равно ЧП.

## 2. Пакеты (monorepo, npm workspaces)

```
packages/contracts     # типы + JSON-схемы всех границ (меняет только оркестратор)
packages/core          # competition: num, parse, graph, routing(+experimental/bmssp), time, sun,
                       #   risk(12 factors), mitigations, counterfactual, i18n, sos, calc
packages/ai            # ask-пайплайн: lang, normalize, gazetteer, intent, retrieve(BM25, dense, RRF),
                       #   evidence, answer templates, abstain, llm-composer (за флагом)
packages/ai-runtime    # адаптеры Embedder/LlmRuntime: node (onnxruntime-node, node-llama-cpp),
                       #   web (onnxruntime-web), android (bridge → native plugins)
packages/vehicle       # ELM327 protocol (allow-list), PID discovery, providers Real/Replay/Manual,
                       #   range estimation, anomaly rules
packages/predict       # eta, network (providers + EWMA/trend + sync policy), location (map matching,
                       #   reachability zone, Kalman), psp-client (FSM, outbox, retry)
apps/cli               # `safetrip` (+ алиас `remiel`): assess | ask | sos | bench
apps/mobile            # Capacitor: src/ (React UI), android/ (Kotlin plugins + FGS)
apps/psp-server        # PSP backend + dispatcher/contacts simulator
tools/{data,oracle,eval,package}
data/                  # KB, graph, layers, mitigations.csv, trips/qa train+val, schemas
research/              # воспроизводимые эксперименты (R2, R3, BMSSP, PoC)
```

Направление зависимостей: `contracts ← core ← ai ← apps/*`; `contracts ← core ← predict ← apps/{mobile,psp-server}`; `vehicle → contracts`. **`core` не зависит ни от `ai`, ни от `predict`, ни от `vehicle`.**

## 3. Competition core

| Модуль | Ответственность |
|---|---|
| `num` | fixed-point (нано-км, полуминуты), перекрёстные сравнения порогов, округление только при выводе |
| `parse` | tolerant reader (синонимы полей, `warnings`, `missing_fields`), построчная изоляция ошибок |
| `graph` | CSR, рёбра `out(u)` отсортированы по рангу ID, координаты узлов из геометрии |
| `routing` | `lexShortest` (ADR-003), `nearestOf`, `reachable(budget)`, режимы Fastest, Safest, Connected, Comfort, FuelEfficient, `kAlternatives`; `experimental/bmssp` за флагом |
| `time`, `sun` | расписание (прибытия, остановки, полночь, сутки), NOAA sunrise/sunset |
| `risk` | 12 `FactorRule` (TRUE/FALSE/UNKNOWN + evidence), level §4.6, дедупликация §4.7 |
| `mitigations` | движок `mitigations.csv` (код, параметр, kk/ru/en, условие) |
| `counterfactual` | поиск минимальных изменений входа (время выезда, вода, топливо, число машин, маршрут через Safest или альтернативы) с перепроверкой через assess; результат становится параметром меры и what-if в UI |
| `sos` | текст ≤ 160 ASCII, транслитерация, приоритеты усечения |
| `calc` | записи расчёта `calc:<trip>#<part>` (открываются в приложении) |

Режим Connected минимизирует длину пути при ограничении на **максимальный непрерывный разрыв покрытия**. Целевая функция не аддитивна, поэтому используется Dijkstra на расширенном состоянии (узел, накопленный текущий разрыв) с отсечением доминируемых меток (R3 §5).

## 4. Local AI

```
question ─► lang (поле lang > правила kk/ru/en) ─► normalize (NFC, lower, skeleton-транслит, стемминг ru/kk-light)
  ─► entity linking (aliases + skeleton exact → char-3gram/Damerau-Levenshtein) + context.node/target
  ─► intent: лексикон × 3 языка → kNN по эмбеддингам прототипов → [флаг llm] constrained LLM-классификатор
     (JSON-грамматика, закрытый набор интентов и слотов; LLM выбирает метку, но не пишет факты)
  ─► calc-intent → core tools (закат и ETA, ближайшая заправка, вода, медпункт, маршрут) → calc record
     kb-intent  → поле места; если поле не найдено → hybrid (BM25 ⊕ dense, weighted RRF) в пределах места или всей KB
  ─► evidence validation: поле существует и непустое, calc вернул значение, контакты только из KB
  ─► answer: шаблон[intent][lang] + текст поля на языке ответа (kk/en переведены заранее, translated:true)
     [флаг llm] перефразирование за валидатором: все числа, имена и ссылки ответа ⊆ evidence, иначе шаблон
  ─► citations | calibrated refusal (отвечать только при P(верно) > 2/3, шкала +1/0/−2)
```

| Среда | Эмбеддер | LLM | Runtime |
|---|---|---|---|
| Docker CLI | `bge-m3` q8 (570 МБ; R2: kk 8/8 top-1) | кандидаты по ablation (Qwen3-1.7B / Qwen3-4B / Gemma 3); kk-генерация только если пройдёт порог качества | onnxruntime-node, node-llama-cpp |
| Android | `multilingual-e5-small` q8 (118 МБ) натив (ORT Android) или WASM | та же GGUF-модель через llama.cpp JNI (NDK), если хватает RAM и скорости | плагины `Embedder`, `LlmRuntime` |
| Общее | одна KB; матрицы эмбеддингов пассажей для каждой модели | — | контракты `Embedder`, `LlmRuntime` в `contracts` |

kNN-интент включается только для модели с откалиброванным порогом (сейчас это `bge-m3`). Для `multilingual-e5-small` такого порога нет, поэтому на Android dense-распознавание интента выключено: интент определяет словарь (ADR-006, уточнение от 30.11).

Шаблонный путь является **fallback по умолчанию** и работает без нейросетей. LLM включается флагом и проходит измерения: корректность, качество kk, доля галлюцинаций, качество отказов, latency, peak RAM, размер, совместимость с телефоном.

## 5. Android-приложение (Capacitor + нативные Kotlin-плагины)

```
┌───────────────────────── WebView (TS) ──────────────────────────┐
│ React UI · @remiel/core · @remiel/ai · vehicle(protocol) · predict │
│ решения: risk, ask, ETA, sync policy, checkpoint triggers, FSM     │
└──────▲──────────────▲──────────────▲──────────────▲───────────────┘
       │ Capacitor bridge (JSON)                                     
┌──────┴─────┐ ┌──────┴──────┐ ┌─────┴──────┐ ┌─────┴──────────────┐
│ CellSignal │ │ ObdTransport│ │ LlmRuntime │ │ Embedder (ORT)     │
│ Telephony  │ │ SPP + BLE   │ │ llamatik   │ │ e5-small / bge-m3  │
│ Connectivity│ │ byte stream │ │ JNI (NDK)  │ │                    │
└────────────┘ └─────────────┘ └────────────┘ └────────────────────┘
┌──────────────────── Foreground Service (type location|connectedDevice) ─┐
│ BackgroundTracker: GPS fixes, сигнал сети, OBD-опрос по плану из TS      │
│ PspSyncWorker: персистентная очередь (SQLite), seq, retry/backoff, HTTP  │
│ исполняет **SyncPlan**, вычисленный в TS (пороги EWMA, интервалы,        │
│ триггеры checkpoint: дистанция до известной зоны без покрытия)           │
└──────────────────────────────────────────────────────────────────────────┘
Стандартные плагины: geolocation, local-notifications, filesystem, preferences, clipboard, sms: intent, keep-awake
Офлайн-карта: MapLibre GL JS + PMTiles через FileSource (обход Range-бага, R4 §3)
```

- **Фон (решение R4b, ADR-012).** `TripAgentService` — foreground service (`location|connectedDevice`, не `dataSync`: на Android 15 у него лимит 6 ч). Внутри работает встроенный **QuickJS** (`quickjs-kt`), который исполняет тот же esbuild-бандл `predict/psp-agent`: чистую функцию `agentStep(state, input, now) → {state, effects[]}` (FSM, EWMA и тренд сети, адаптивный период, решение о checkpoint). Kotlin содержит только источники (GNSS, сеть, OBD-байты) и интерпретатор эффектов (Outbox SQLite, HttpSender, StateStore, Notifier, alarms), правил в нём нет. Паритет V8 и QuickJS побайтовый [M R4b]. Пока поездка активна, у состояния PSP один писатель — агент; WebView шлёт команды и рендерит события. Fallback A(iv), если QuickJS-гейт не пройден до 29.11 14:00: агент живёт в WebView под FGS, outbox и HTTP нативные, режим помечен как best-effort.
- **Хранилище.** Нативная SQLite (outbox, телеметрия, журнал событий) доступна и сервису, и JS (через плагин). IndexedDB и Preferences хранят UI-состояние, черновики SOS и контрольное время.
- **Восстановление.** При старте FSM восстанавливается из журнала. Сервис перезапускается (`START_STICKY`) и досылает очередь по `seq`.
- **Модели** (GGUF, ONNX) не входят в APK. Их доставляет офлайн-пакет (`adb push` или копирование на этапе подготовки в `getExternalFilesDir`), целостность проверяется по SHA-256 из манифеста.

## 6. PSP

```
Mobile (psp-client FSM, outbox) ──HTTPS──► psp-server
                                            ├─ API: /trips (register→ACK+token), /pings (batch, seq),
                                            │       /extend, /arrived, /safe (token+PIN), /cancel
                                            ├─ store: node:sqlite WAL, append-only events, UNIQUE(trip,seq)
                                            ├─ watchdog: server clock, T_c, T_alert = T_c + grace(45–60)
                                            ├─ zone: core.routing.reachable(last_fix, now − t0) → edge intervals
                                            ├─ notifier: симулятор диспетчерской + тестовые контакты (идемпотентно)
                                            └─ dispatcher UI: последняя подтверждённая точка ≠ предполагаемая зона,
                                               метка «НЕПОДТВЕРЖДЁННАЯ», закрытие только PIN или оператором с причиной
```
Протокол, FSM и инварианты: `docs/predictive_sos_protocol.md`.

## 7. Потоки данных: конкурсные команды

- `assess`: trips.jsonl → parse → граф (по умолчанию или `--graph`) → маршрут по дням (lexShortest) → расписание → топливные интервалы и разрывы покрытия → 12 факторов → дедупликация → уровень → меры + counterfactual → summary kk/ru/en → `assess.jsonl` + `assess.jsonl.calc.jsonl`.
- `ask`: qa.jsonl → пайплайн §4 → `answers.jsonl` (+ calc-сайдкар).
- **Parity:** одни и те же входы через CLI и через мобильный бандл (headless) дают побайтово равные выходы.

## 8. Офлайн-пакет

`manifest.json` (версия, дата данных, файлы, SHA-256, размеры, лицензии) · граф (GeoJSON + CSR) · слои · KB + газеттир · индексы BM25 и матрицы эмбеддингов (по модели) · модели (ONNX, GGUF) · PMTiles · `mitigations.csv`. Бюджет ≤ 4 000 000 000 байт; размер считает `make package`.

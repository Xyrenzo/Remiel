# @remiel/core

Конкурсное ядро: чистые детерминированные функции, без зависимостей от `ai`, `predict`, `vehicle`, `ai-runtime`.

| Модуль `src/<m>/` | Владелец | Содержание |
|---|---|---|
| `num` | CORE (S1) | fixed-point: нано-км, полуминуты, сравнения порогов, округление при выводе |
| `parse` | CORE (S1) | tolerant reader входов (trips, graph, qa), `warnings`, `missing_fields` |
| `model` | CORE (S1) | внутренние типы `TripEvaluation` (маршрут по дням, расписание, топливо, разрывы связи) — граница CORE → RISK |
| `config` | CORE (S1) | загрузка `config/features.json` + `REMIEL_FEATURES`, `config/competition.json` |
| `time`, `sun` | CORE (S1) | расписание, NOAA sunrise/sunset |
| `calc` | CORE (S1) | calc-записи `calc:<trip>#<part>` |
| `graph`, `routing` | GRAPH (S2) | CSR, ранги ID, lexShortest, режимы, reachability, backend-адаптер (BMSSP за флагом) |
| `risk`, `mitigations`, `counterfactual`, `i18n`, `sos` | RISK (S4) | 12 факторов, уровень, меры, counterfactual, тексты kk/ru/en, SOS |

`src/index.ts` и `package.json` меняет только оркестратор.

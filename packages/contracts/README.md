# @remiel/contracts

Типы и JSON-схемы всех границ между потоками. Один файл на область, у каждого файла один владелец.

| Файл | Владелец | Потребители |
|---|---|---|
| `src/features.ts` | Orchestrator (S0) | все |
| `src/competition.ts` | CORE (S1), коды факторов и мер: RISK (S4) | RISK, AI, QA, UI, REL |
| `src/geo.ts` | DATA-GEO (S5a) | CORE, GRAPH, RISK, UI, PREDICT |
| `src/kb.ts` | DATA-KB (S5b) | AI, UI, RISK |
| `src/ai-runtime.ts` | AI (S6) | ANDROID, UI, CLI |
| `src/vehicle.ts` | VEHICLE (S9) | ANDROID, UI, PREDICT |
| `src/predict.ts` | PREDICT (S10) | UI, ANDROID, PSP |
| `src/psp.ts` | PSP (S11): HTTP API DTO | PREDICT, ANDROID, UI |
| `src/psp-agent.ts` | PREDICT (S10): agentStep, состояние, эффекты | ANDROID, PSP |
| `src/mobile-bridge.ts` | ANDROID (S7) | UI, AI, VEHICLE, PREDICT |
| `src/weather.ts` | WEATHER | MOBILE-UX |
| `schemas/*.schema.json` | владелец соответствующего `.ts` | QA, REL (публикуются в репозитории по ТЗ) |

Правила:
- Только типы, константы и чистые валидаторы. Runtime-зависимостей нет.
- Владелец публикует свой файл коммитом в своей ветке. Оркестратор проверяет и сливает в `master`.
- Чужой файл не редактируется. Нужное изменение описывается в `progress/<stream>.md` в разделе `CONTRACT_REQUEST`.
- Ломающие изменения после слияния согласуются с оркестратором и потребителями.

# ADR-011: Feature flags и изоляция конкурсного ядра

- Статус: PROPOSED
- Дата: 2026-11-28

## Context
Extended scope включает экспериментальные модули (BMSSP, LLM, PSP, OBD, Network Intelligence, Predictive Location, ETA), а ТЗ требует стабильных `assess` и `ask` в Docker без сети. Незавершённый эксперимент не должен ломать сдачу.

## Decision
- `config/features.json` + переменная окружения `REMIEL_FEATURES` (список флагов). Для CLI по умолчанию все флаги выключены, кроме тех, что прошли ablation и замер времени: решение фиксируется в README.
- `packages/core` не импортирует `ai`, `predict` и `vehicle` (проверяется правилом `dependency-cruiser` или скриптом в `make ci`).
- BMSSP подключается как `routing.backend = 'bmssp-experimental'` только в режимах research и bench. Конкурсный путь всегда использует Dijkstra.
- Тест `isolation`: прогон val-входов со всеми комбинациями флагов даёт байт-в-байт одинаковые `assess.jsonl`. `answers.jsonl` меняется только при флаге `llm`, и этот флаг проверяется отдельно ablation-ом.
- Сбой опционального модуля (исключение, нет модели) записывается в `warnings` и откатывается на базовый путь, без silent failure.

## Validation
`make ci` включает тесты `isolation` и `deps-boundary`.

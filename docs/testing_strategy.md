# Testing Strategy

Цель: каждое утверждение о корректности опирается на автоматический тест, который запускается одной командой (`make test`). Отчёт агента-разработчика доказательством не является: результат принимает A01 (QA) по acceptance criteria.

## 1. Уровни тестов

| Уровень | Что проверяет | Инструмент | Где |
|---|---|---|---|
| Unit | каждая функция core: `num`, `graph`, `routing`, `time`, `sun`, каждый из 12 факторов, `level`, `mitigations`, `sos`, `ask/*` | vitest | `packages/*/test` |
| Golden / acceptance | Приложение А ТЗ (AT-01…AT-18), T-001, Q-001, пример T-002 из §4.7 | vitest + JSON fixtures | `tests/acceptance/` |
| Property-based | маршрут = brute force на случайных малых графах (≥ 5000); SOS всегда ≤160 и ASCII; dedup идемпотентен; уровень монотонен: добавление фактора не понижает уровень; UNKNOWN никогда не даёт green | fast-check | `packages/core/test/prop` |
| Differential | core против независимого Python-оракула (написан другим агентом только по ТЗ) на 50+ размеченных и 1000+ сгенерированных поездках | pytest + сравнение JSONL | `tools/oracle/` |
| Contract | точные сигнатуры CLI; один выход на каждый входной ID; выходы валидны по JSON-схемам; построчная изоляция ошибок; exit code | vitest + ajv | `apps/cli/test` |
| Parity | CLI и web-бандл дают побайтово одинаковые результаты assess и ask на одном наборе | vitest (node + jsdom/headless) | `tests/parity/` |
| Offline compliance | `docker run --network none --cpus 4 --memory 8g` на val-выборке; `fetch` и `http` подменены на throw в тестах; статический grep по сетевым вызовам в core | Makefile + shell | `make docker-test` |
| Performance | время assess на поездку, ask на вопрос (с загрузкой моделей), peak RSS, размер пакета | `tools/eval/bench` | `make bench` |
| Failure injection | битые строки JSONL, неизвестные узлы, недостижимые цели, пустой граф, нулевые и отрицательные длины, дубли ID, отсутствие каждого обязательного поля | vitest | `tests/fault/` |
| UI e2e (smoke) | офлайн-режим: изменить условие → пересчёт; вопрос → открыть ссылку; SOS → текст и статус; контрольное время пережило перезагрузку | Playwright, offline context | `apps/web/e2e` |
| PSP integration (EXT) | дубликаты, пакеты не по порядку, рестарт сервера, рестарт клиента, просроченный дедлайн, ложная тревога, восстановление | vitest + реальный SQLite | `apps/psp-server/test` |

## 2. Правила

- Тест на граничный случай пишется **до** реализации фактора (A01 пишет AT-фикстуры независимо от A02).
- Ни одна задача не переходит в `VERIFIED` без зелёного `make test` в чистом клоне.
- Регрессия: каждый найденный баг сначала превращается в падающий тест.
- Синтетические данные помечаются (`"synthetic": true`) и в метрики «реального» качества не входят.

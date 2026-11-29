# ADR-008: PSP как изолированный сервис Node + SQLite

- Статус: PROPOSED (P2)
- Дата: 2026-11-28

## Context
Predictive SOS Protocol — EXT-функция вне ТЗ (§4.10: доставка в 112 вне объёма). Она не должна влиять на офлайн-функции.

## Decision
- `apps/psp-server`: Node (`node:http` или Fastify), встроенный `node:sqlite` (без нативных зависимостей) в режиме WAL.
- FSM — чистая функция в `packages/core/psp`, общая для клиента, сервера и тестов.
- Зона поиска считается time-bounded Dijkstra из `packages/core/routing`.
- Сервер не входит в образ `safetrip` и запускается отдельно (`make psp-demo`).

## Rationale
Один язык с core позволяет переиспользовать FSM, схемы и роутер (R5 §B9). Go или Python добавили бы третий тулчейн ради одного дня работы.

## Validation
Табличные тесты FSM (R5 §B8) и интеграционные тесты отказов: дубли, нарушенный порядок, `kill -9` сервера, расхождение часов.

# ADR-001: TypeScript monorepo с общим вычислительным core

- Статус: PROPOSED (ждёт утверждения пользователя)
- Дата: 2026-11-28

## Context
Конкурсная логика должна быть общей для CLI в Docker (`--network none`, 4 CPU, 8 ГБ) и для офлайн-приложения, без двух реализаций. До дедлайна около 38 ч, команда — один человек и AI-агенты. На машине есть Node 24, Python 3.14 и Go 1.26; Android SDK и JDK 17+ отсутствуют, Flutter не установлен (R4 §1).

## Alternatives
| Вариант | Суть | Баллы (R4) |
|---|---|---|
| A | TS core + Node CLI + React/Vite PWA + Capacitor Android | **59** |
| B | Kotlin/JVM core + JVM CLI + Jetpack Compose | 55 |
| D | Flutter/Dart core + `dart compile exe` | 51 |
| C | Python core + FastAPI + веб на ноутбуке (телефону доступны только браузерные API) | 45 |

## Decision
Вариант A. Структура: npm workspaces `packages/core` (чистый TS без I/O), `packages/ai-runtime`, `apps/cli`, `apps/web`, `apps/psp-server`.

## Rationale
- Это единственный вариант, где одна и та же сборка core исполняется и в Docker CLI, и в браузере или WebView телефона. Проверено PoC: `docs/research/poc/r4`, Node 24 запускает `.ts` напрямую, Vite встраивает тот же модуль.
- Для AI-агентов это самый быстрый цикл разработки, и сложных тулчейнов на машине не требуется.
- Производительность подтверждена замером: маршрут на графе 49k узлов / 119k рёбер считается за 2.4 мс (R3).
- Docker-образ на базе `node:24-slim` мультиархитектурный (amd64 и arm64).

## Consequences
- Плюсы: нет дублирования логики, один язык для тестов, быстрые итерации.
- Минусы: фоновая работа на Android требует нативных плагинов (WebView засыпает); Classic SPP доступен только через сторонний плагин `@e-is/capacitor-bluetooth-serial`; LLM на телефоне медленная (WASM в один поток).
- Build-time утилиты обработки OSM могут быть на Python (ADR-009). Runtime и бизнес-логика только на TS.

## Validation
Parity-тест CLI против web-бандла на одном наборе поездок (`tests/parity`), запуск в Docker `--network none`.

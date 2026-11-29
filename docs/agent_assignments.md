# Agent Assignments — Remiel

Потоки, каталоги, deliverables, критерии приёмки и бюджеты: `docs/implementation_plan.md` §2. Здесь только соответствие ролям директивы и правила работы.

## 1. Роли директивы → агенты

| Роль директивы | Агент (поток) |
|---|---|
| 01 Competition Compliance | QA (S12): фикстуры по ТЗ, оракул, аудит compliance |
| 02 Systems Architecture | Orchestrator (S0) |
| 03 Mobile Engineering | ANDROID (S7) |
| 04 Graph Algorithms & Routing | GRAPH (S2) + BMSSP (S3) |
| 05 Risk Intelligence | RISK (S4) |
| 06 Offline AI & NLP | AI (S6) |
| 07 Geospatial & Data Engineering | DATA-GEO (S5a) + DATA-KB (S5b) |
| 08 Vehicle Intelligence | VEHICLE (S9) |
| 09 Predictive Safety Systems | PREDICT (S10) + PSP (S11) |
| 10 Product Design & UX | UI (S8) |
| 11 QA & Evaluation | QA (S12) + эфемерные ревьюеры |
| 12 Build, Release & Docs | REL (S13) |
| — Competition Core / CLI | CORE (S1) |

## 2. Правила

- **Worktree на агента** (`delegate_task isolation: worktree`), ветка `agent/<stream>`. Сливает оркестратор после зелёного `make ci` и ревью.
- **Контракты** (`packages/contracts`) меняет только оркестратор. Агент, которому нужно изменение, описывает его в итоговом отчёте или в `CONTRACT_REQUEST.md` своего каталога. Оркестратор вносит изменение и уведомляет затронутые потоки.
- **Моки вместо ожидания.** Каждый поток с первого часа работает против контрактов и моков. Реальные зависимости подключаются на интеграциях I1, I2, I3.
- **Независимость проверки.** QA пишет фикстуры Приложения А и Python-оракул только по ТЗ, не читая кода RISK и CORE. Ревьюер — новый агент на каждое ревью.
- **Статусы задач:** BACKLOG → READY → IN_PROGRESS → REVIEW → VERIFIED → DONE. VERIFIED ставит QA, DONE ставит оркестратор после слияния.
- **Отчёт агента** (каждые ~3 ч и в конце): что сделано, доказательства (команды и вывод), открытые проблемы, блокеры, запросы на изменение контрактов.

## 3. Phase 0 (выполнено или идёт)

| ID | Тема | Статус | Артефакты |
|---|---|---|---|
| R1 | Геоданные и источники KB | готово | `docs/research/R1_geodata.md`, `research/r1-geodata/` |
| R2 | Офлайн-AI | готово | `docs/research/R2_offline_ai.md`, `research/r2-offline-ai/` |
| R3 | Маршрутизация | готово, воспроизведено | `docs/research/R3_routing_bmssp.md`, `research/r3-routing/` (README, results) |
| R4 | Мобильный стек | готово | `docs/research/R4_mobile_stack.md`, `research/r4-shared-core-poc/` |
| R4b | Capacitor против React Native и других | готово (A(ii), QuickJS-агент) | `docs/research/R4b_mobile_architecture.md`, `research/r4b-quickjs-parity/` |
| R5 | ELM327 и PSP | готово | `docs/research/R5_vehicle_psp.md` |
| MOB-PoC | APK: core, GPS, BT, сеть, хранилище, AI runtime | код готов, Gradle-конфигурация и зависимости OK; сборка ждёт Android SDK; проверки на телефоне не проведены | `research/mobile-poc/`, `docs/research/R6_mobile_poc.md` |
| OBD-PoC | ELM327 probe + план аппаратных тестов | готово (61/61 тестов, симуляция OK; проверено оркестратором) | `research/obd-probe/`, `docs/hardware_test_plan.md` |
| BMSSP | отдельное исследовательское направление (S3) | идёт | `research/bmssp/`, `docs/research/R7_bmssp.md` |

## 4. Модели, провайдеры и лимиты (29.11 13:45)

**Что выяснено.** Достоверность указана в скобках.
- **Claude**: один аккаунт-подписка. Все модели Claude (Opus, Sonnet, Haiku, Fable) и все поверхности (claude.ai, Desktop, Claude Code) расходуют общий бюджет: скользящее 5-часовое окно плюс недельный лимит [источники]. Opus расходует его быстрее, чем Sonnet. Есть ли отдельный недельный лимит только для Sonnet, источники расходятся [не проверено]. Наблюдение [M]: 28.11 около 21:50 лимит 5-часового окна исчерпан при 4 агентах Opus xhigh и оркестраторе; сброс был в 22:00. Остаток видно только в `/usage` у пользователя.
- **Codex**: отдельный провайдер и отдельный аккаунт ChatGPT, свои 5-часовой и недельный лимиты, от Claude не зависят [источники]. Точные цифры показывает `/status` в Codex CLI.
- **API**: платные API-ключи не используются; подключать их без согласия пользователя нельзя. Действуют лимиты уровня аккаунта.
- **Параллелизм**: опубликованного ограничения на число одновременных сессий нет. Реальный предел задаёт скорость расхода окна, поэтому число активных агентов регулируется по факту.

**Распределение** (по сложности задачи):

| Поток | Провайдер / модель / effort | Почему |
|---|---|---|
| S0 Orchestrator | Claude Opus 5.5 xhigh | архитектура, слияния, проверка |
| S1 CORE | Claude Opus 5.5 high | конкурсная семантика, самая дорогая ошибка |
| S3 BMSSP | Claude Opus 5.5 (запущен 28.11) | сложный алгоритм, завершает к 16:00 |
| MOB-PoC | Claude Opus 5.5 (запущен 28.11) | ждёт SDK, затем APK и проверка на устройстве |
| S12 QA | Claude Sonnet 5.5 high | независимый оракул по ТЗ; другой провайдер, чем у RISK |
| S5b DATA-KB | Claude Sonnet 5.5 high | веб-источники, тексты kk/ru/en |
| S4 RISK | Codex gpt-6.2-sol high | 12 факторов, counterfactual |
| S2 GRAPH | Codex gpt-6.2-sol high | алгоритмы маршрутизации по эталону R3 |
| S5a DATA-GEO | Codex gpt-6.2-sol high | Python-пайплайн OSM |
| S6 AI | Codex gpt-6.2-sol high | RAG, эмбеддинги, LLM |
| S11 PSP | Codex gpt-6.2-sol high | сервер, watchdog, отказоустойчивость |
| S7 ANDROID | Codex gpt-6.2-sol high | Kotlin-плагины, FGS, QuickJS |
| S8 UI | Codex gpt-6.2-sol high | React, MapLibre |
| S10 PREDICT (волна 2) | Codex gpt-6.2-sol high | ETA, сеть, локация, PSP-клиент |
| S9 VEHICLE (волна 2) | Codex gpt-6.2-sol medium | перенос готового `research/obd-probe` |
| S13 REL (волна 2) | Codex gpt-6.2-sol medium | Docker, пакет, хостинг |

**Отказоустойчивость.** Каждый агент ведёт `progress/S<n>-<NAME>.md` по `docs/agent_protocol.md` §3. Если у провайдера кончился лимит, поток продолжает агент другого провайдера с того же места. Потоки критического пути получают приоритет. Состояние оркестрации записывается в `progress/S0-ORCH.md`, чтобы работу мог продолжить оркестратор в другой сессии.

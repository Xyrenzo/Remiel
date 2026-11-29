# ADR-012: Фоновый PSP-агент — TS-бандл в QuickJS внутри foreground service

- Статус: ACCEPTED provisionally (29.11 19:05). Телефон CPH2591, Android 15: QuickJS = WebView побайтово, ~1 мс на шаг, FGS стартует. Фоновое выживание (T6 экран выключен, T7 смахивание, T8 kill) ещё не проверено; порог отказа: нет шагов при выключенном экране или разрыв > 120 с. Fallback A(iv) реализован только в нативной части, UI его не вызывает
- Дата: 2026-11-28

## Context
PSP, Network Intelligence и запись телеметрии должны работать при выключенном экране и после уничтожения Activity. Логику нельзя дублировать в Kotlin. В Capacitor JS сам по себе не паузится, но HTTP из WebView троттлится через 5 мин, а после смахивания задачи WebView уничтожается. `@capacitor/background-runner` даёт ≥ 15 мин, ~30 с и не хранит состояние (R4b §1).

## Alternatives
(i) нативный I/O, решения только в foreground; **(ii) TS-агент в QuickJS внутри FGS**; (iii) background-runner; (iv) агент в WebView под FGS; (v) Javet V8. React Native: фоновая модель та же, выигрыш только в LLM (`llama.rn`), но придётся выбросить PoC и web-UI и принять риски C++-сборки на Windows (R4b §2: 57 против 47 взвешенных баллов).

## Decision
(ii): `io.github.dokar3:quickjs-kt` 1.0.19 (Apache-2.0) в `TripAgentService` (`location|connectedDevice`). Агент — чистая функция из `packages/predict/psp-agent`; Kotlin содержит источники и интерпретатор эффектов. Тяжёлые алгоритмы (assess, Dijkstra) в агент не попадают: QuickJS примерно в 9 раз медленнее V8 [M]. Зону поиска считает сервер. Fallback: (iv).

## Validation
Паритет-тест: один бандл в Node `vm` и в `quickjs-emscripten` даёт равные SHA. Устройство: «экран выключен 20 мин → сеть пропала → вернулась → outbox доставлен» (MOB-PoC п.9).

## Current task

S7 Android infrastructure, resumed 2026-11-29 ~18:20 UTC+5 from master `e95bf2b` on branch `t3/android-agent-resume`.
The debug APK builds with the UI bundle and the native layer. **The product APK has not run on any device** (`adb devices` was empty, no AVD). Waiting for the user's run of `docs/android_device_checklist.md`.

## Changed files

- `apps/mobile/android/**`: new `AgentRuntime.kt`, `TripAgentService.kt`, `TripAgentPlugin.kt`, `ObdSource.kt`, debug `DiagnosticsActivity.kt`; rewritten `TripStore.kt`, `PspHttpSender.kt`, `OutboxPlugin.kt`; edits to `CellSignalPlugin.kt`, `SmsHandoffPlugin.kt`, `TripNotifications.kt`, `MainActivity.java`, strings, Gradle files, debug manifest.
- `apps/mobile/plugins/`: `build-agent.mjs`, `agent-entry.ts`, `agent-psp.e2e.mjs`, `build-apk.ps1`; removed `r4b-agent.ts`.
- `apps/mobile/src/screens/MapCanvas.tsx` (**S8-owned**, see CONTRACT_REQUEST 1).
- `docs/android_device_checklist.md`, `progress/S7-ANDROID.md`.
- `packages/contracts/src/mobile-bridge.ts`: unchanged in this session (published in `4b1715f`).

## Decisions

- Kotlin no longer implements the PSP wire format. The old `PspHttpSender` was written against a draft (`consent.version`, `contacts[].address`, `eta.deadline_s`, `/manual_sos`) and did not match the published contract. Now `preparePspRequest`/`decodePspResponse` from `packages/predict` run in QuickJS; Kotlin does transport, SQLite and sources.
- Found in S10 `wire.ts`: control paths are `/manual_sos` and `/need_help`, the S11 server routes are `/manual-sos` and `/need-help`. Rewritten in `agent-entry.ts` until S10 fixes it.
- AGP 9.2.0, Gradle 9.4.1, compileSdk 37, targetSdk 36, minSdk 26, arm64-v8a only. quickjs-kt 1.0.19 requires compileSdk 37; same combination as the PoC build that ran on the phone (`06335a8`).
- DB schema reset to a new file `remiel-agent.db` v1 (no product APK had been built before, so no migration).
- ELM327 allow-list: parsed from R5 research (packages/vehicle is not in this base), modes 01/09 and init AT only. `ObdTransport.write` rejects everything else. `ObdSource` polls 010D, 012F, 0105, ATRV.
- Debug-only launcher "Remiel тест" because the UI does not call `TripAgent` yet; without it the gate cannot be run.
- Basemap is staged at build time from `<cache>/build/geo/mangystau.pmtiles` into generated assets (not in git). A missing file only prints a warning.
- Models are not in the APK. Delivery: `adb push` to `Android/data/kz.remiel/files/models/`, SHA-256 verified by the `Embedder`/`LlmRuntime` plugins (checklist T11).

### Device facts (user's PoC run, 2026-11-29 15:07-15:15 UTC+5, app `kz.remiel.mobilepoc`, results JSON from the T3 attachment)

CPH2591, Android 15 (SDK 35, build AP3A.240617.008), WebView Chrome 157.0.8103.50, 8 hardware threads, `navigator.deviceMemory` 4 (a bucketed hint, not exact RAM), ABIs arm64-v8a/armeabi-v7a/armeabi, cross-origin isolation off. SIM: LTE, MCC/MNC 401-02, mobile data disconnected during the test (Wi-Fi active).

| PoC check | Result |
|---|---|
| 02 offline launch | ok: all resources from https://localhost; the 2 CSP violations are the deliberate probe |
| 03 shared TS core | ok: T-001 = 120 |
| 04 GPS | ok: first fix 2.3 s ±20 m, later 1.8 s ±14 m; 10 s watch gave 0 fixes (phone stationary) |
| 05a BLE scan | ok: 12 devices, no ELM |
| 05b BT Classic | ok: 10 bonded, no ELM |
| 06 cell signal | ok: LTE RSRP -104/-100; SignalStrength RSRQ/RSSNR null while CellInfo had -10/2 (product sampler now falls back to CellInfo) |
| 07 storage restart | ok on the second launch (Preferences, JSONL, IndexedDB survived); first launch `partial` as expected |
| 08 clipboard | ok. Notification and SMS checks: not run |
| 09 parity | ok twice: V8 = QuickJS = `d4c7862e495fc61c`; QuickJS load 10-47 ms, one step 0.49-1.16 ms, parity workload 1.03-1.46 s vs 0.16-0.18 s in V8 |
| 09 agent start/stop | start ok (notifications granted), stopped 36 s later |
| 09 agent result (screen off), swipe, kill | **not run** (no record in the JSON) |
| 10a / 10b embedders | not run |
| 10c LLM | partial: `llama_jni` loaded in 156 ms; no GGUF on the phone, no generation |
| 11 PMTiles | `FetchSource` broken in this WebView (Range returns 206 with an over-long body); `Blob` + `FileSource` ok. The UI uses `FileSource` |

### ADR-012 gate (2026-11-29 ~18:50)

**Decision: keep (ii) QuickJS inside the foreground service as the default. Engine feasibility passes on the device; background survival is not proven yet.**
- Proven on device (PoC): quickjs-kt runs on this arm64 phone, byte parity with V8, step time about 1 ms, location FGS starts.
- Missing: screen-off stepping, network loss and delivery, swipe, process kill and restore. Required tests: checklist **T6, T7, T8** on the product APK.
- Fail criterion for T6: `stepsWhileScreenOff = 0` or `maxStepGapScreenOffMs > 120000` after the battery settings are applied and one retry.
- Fallback state, stated plainly: the native side of A(iv) exists (`runtime: 'webview'`, `agentInput`/`getPendingInput`/`applyStep`), but no WebView-side adapter calls it, so the fallback is **not** end to end. A WebView agent also stops when the task is swiped away.

### Sizes

- APK (clean build, basemap included): 89,330,204 bytes. Native libs 72.7 MB (onnxruntime 36.3, llama_jni 24.1, llama/ggml/omp/whisper ~11.2, quickjs 1.0), basemap 10.75 MB (stored uncompressed), dex ~4 MB compressed, web assets ~0.7 MB compressed.
- Models (outside APK): e5-small q8 118,308,185 B; Qwen3-1.7B Q4_K_M 1,107,409,472 B. 1.7B may not fit this phone's memory (untested).

## Test results

1. Debug APK build — `powershell -ExecutionPolicy Bypass -File apps\mobile\plugins\build-apk.ps1 -Clean` → exit 0, `BUILD SUCCESSFUL in 1m 2s` (first at `9d1f1a3`). Final: same command at `f262a91` (this branch with master `49bcb75` merged) → `BUILD SUCCESSFUL in 44s`, 89,330,204 bytes, sha256 `d5a0efa7ddf9275ddea7ab0a6e14c886d060ba0f85c05227631743645ebb6af0` (same hash as the pre-merge build at `5d77fc9`). e2e re-run after the merge: pass. Copy: `<cache>/build/S7-ANDROID/remiel-debug.apk`.
2. APK content — `unzip -l`: `assets/agent/{agent.js,manifest.json,obd-allowlist.json}`, `assets/public/tiles/mangystau.pmtiles` (Stored), `maplibre-gl-worker-*.js`, `lib/arm64-v8a/*`. `aapt2 dump badging`: `kz.remiel`, targetSdk 36, arm64-v8a, launchers `MainActivity` and `DiagnosticsActivity`. `apksigner verify` (Android Debug cert) and `zipalign -c -P 16` pass.
3. Agent parity (desktop) — `node plugins/build-agent.mjs`: 35,407 B, Node = QuickJS-WASM = `7c752e496696…`; basemap sha256 `26e115262285…d460fdc`. On-device parity of this bundle: not tested (T2).
4. Protocol e2e (desktop) — `node --test plugins/agent-psp.e2e.mjs` (in `apps/mobile`): 1/1 pass; `{"backlog_while_offline":6,"seq":12,"acked":12,"trip":"ALERT_ACTIVE"}`, `POST /trips 201`, pings 200, `manual-sos` 200. Uses the APK bundle against the real PSP server with an in-memory journal; it does not execute Kotlin or SQLite.
5. Web map (desktop headless Chrome, 360x740, real basemap) — `data-map-state=ready`, worker `maplibre-gl-worker-*.js` loaded, 0 page errors, 0 remote requests. Not tested in Android WebView.
6. PSP server start with the checklist's env variables — `/health` ok, `/policy` ok, `/dispatcher` 200 (loopback only; LAN and firewall not tested).
7. `npm run typecheck -w @remiel/mobile` → 2 errors, both in S8 `Telemetry.tsx:123,126` (`TextKey`), none in S7 files. `npm test -w @remiel/mobile` → 0 tests. `test:e2e` → `src/tests/offline.e2e.mjs` is missing in this base.
8. Android lint — `gradlew :app:lintDebug` at `f262a91`: exit 0, 0 errors, 21 warnings (newer dependency versions, unused template resources, icon and KTX hints).

Not verified on a device (implemented, compiled only): CellSignal, ObdTransport SPP and BLE, TripAgentService/FGS, QuickJS in the product app, Outbox/HttpSender/StateStore, notifications, alarms, WorkManager backstop, boot receiver, restore after kill, SMS handoff, permissions flow, Embedder, LlmRuntime. The webview runtime mode has no caller at all. No ELM327 was connected.

## Unfinished actions

- User device run: checklist T1-T10 (gate T6-T8), then T11/T12 optional.
- After other streams merge: rebuild with `build-apk.ps1 -Clean` for I2.
- UI integration of TripAgent (S8) and AI runtimes (S6/S8).

## Next step

Merge this branch, rebuild the APK, give it to the user with `docs/android_device_checklist.md`; update the ADR-012 gate from the T6-T8 reports.

## Blockers

- No phone connected to this machine and no emulator image: device acceptance needs the user.

## CONTRACT_REQUEST

1. S8: I changed `src/screens/MapCanvas.tsx` (keep on merge): `import * as maplibre` (maplibre-gl 6 has no default export, the bundle did not build) and `setWorkerUrl` with a `?worker&url` import (the worker file was not emitted, so the map could not work in a built app).
2. S8: the UI never calls `TripAgent`; `checkIn` uses the in-memory simulator, so the APK's real background trip is reachable only from the debug screen. Wire `window.remielMobileServices.checkIn` to `TripAgent.start/command/getState` per `mobile-bridge.ts`. `start({tripId, plan, sync:{endpoint}, config:{grace_s:3600}})`, where `tripId === plan.trip_id` and `plan` is `AgentTripPlan`.
3. S8: `services.ts` reads `CellSignal` as `{ts, cells[]}` and calls `SmsHandoff.compose({to:""})`. The plugins now accept both (aliases added); switching the reader to `MobileCellSample` is preferable.
4. S10: fix `wire.ts` control paths to `manual-sos`/`need-help`, then drop the rewrite in `agent-entry.ts`.
5. Architect/orchestrator: record the ADR-012 gate state above in the ADR (not an S7 file).
6. S8: fix the two `TextKey` type errors in `Telemetry.tsx`.

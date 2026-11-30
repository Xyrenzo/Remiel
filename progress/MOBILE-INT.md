# MOBILE-INT (mobile integration)

## Current task

Resumed 2026-11-30 01:12 UTC+5 on `agent/MOBILE-INT-3` = `agent/MOBILE-INT-2` (WIP checkpoint `552f8b4`) + master, then merged master again at `d4f0878` (includes CORE-FIX), merge commit `b5d16d3`.
Code, l10n P1, checklist and tests are done. **Nothing in this APK has run on a phone**; device acceptance is the user's `docs/android_device_checklist.md` run.

## Changed files

- Checkpoint (`552f8b4`): vehicle screen and session, OBD allow-list generator, synthetic replay, packaged graph/places, check-in plan from the assessed route, i18n, tests (`git show --stat 552f8b4`).
- This session: `apps/mobile/src/{App.tsx,bridge.ts,services.ts,domain/{agent-checkin,engine}.ts,i18n/{en,kk,ru}.json}`, `src/tests/{offline.e2e.mjs,real-data.test.ts,agent-checkin.test.ts,engine.test.ts}`, `android/app/src/main/{java/kz/remiel/{TripNotifications,TripAgentService,TripStore}.kt,res/values{,-en,-kk}/strings.xml}`, `docs/android_device_checklist.md`, this file.

## Decisions

- One vehicle source at a time (`domain/vehicle-session.ts`). Advice is a planner hint: it never reaches `TripInput` or the assess/ask records (e2e compares the level and summary before and after vehicle input).
- The native allow-list is `ELM327_ALLOWED_COMMANDS` of `@remiel/vehicle`, re-checked by `plugins/obd-policy.mjs` (AT setup, mode 01, `0900`/`0902` only; the build fails on anything else).
- Notification texts follow the **app** language: the trip start carries `language`, `TripStore.activate` stores it, receivers read it after a restart. A language change during a trip applies from the next trip. Without a language (debug screen) the phone language applies; default resources are Russian.
- Simulator term: kk «Бақылау симуляторы», ru «Симулятор контроля поездки», en "Trip monitoring simulator". All kk/ru/en texts stay `machine_translated`.
- CORE-FIX enabled turn restrictions only for `imported` graphs. `data/geo/turn_restrictions.json` describes the packaged graph, so the merge applies them to `bundled` too (alternative routes only; the app's assess line still equals the CLI's bytes).
- The in-app demonstration's simulated fix and search zone are cleared when the road graph changes (they were drawn from the fictional practice graph on the real map).
- Route search on the regional graph waits for a button (`AUTO_ROUTE_SEARCH_EDGES`).
- Release variant: `assembleRelease` builds without secrets but is **unsigned**, so it cannot be installed. Not signed here: that needs the owner's release key. The release manifest also forbids cleartext, so it cannot reach an `http://` simulator. The debug APK is the device artifact.

## Test results

On `b5d16d3` (after `npm ci`):

- `npm run typecheck` (all workspaces) → exit 0.
- `npm test -w @remiel/mobile` → 30/30 (CLI byte parity on practice and regional data; real route through both check-in providers: 334 edges).
- `npm run test:e2e -w @remiel/mobile` → 10/10 in headless Chrome at 360 px, no external requests or page errors. Desktop: regional graph load 2.4 s, assess 0.19 s, ask 0.2 s.
- `node plugins/build-agent.mjs && node --test plugins/agent-psp.e2e.mjs` (in `apps/mobile`) → 1/1; Node = QuickJS-WASM parity `52f5ce3c…`; 288 allow-listed commands.

Before the second merge (`eb84e6f`):

- `gradlew --no-daemon :app:lintDebug :app:assembleRelease` → exit 0, `BUILD SUCCESSFUL in 7m 18s`, lint 0 errors, 23 warnings (S7 had 21). New: `AppBundleLocaleChanges` (matters only for a Play app bundle with language splits; we ship an APK) and a KTX style hint.
- PSP simulator with the checklist's variables, loopback: listening after 4.2 s, 121591 edges, `/health`, `/policy`, `/dispatcher` → 200. LAN and firewall not tested.
- Desktop Chrome JS heap (one run, settled values after GC, not the parsing peak): 5 MB → 80 MB after graph load → 100 MB after assess. The graph is 66 MB unpacked. Not measured on a phone.

APKs in `C:\Users\kwezz\.t3\projects\remiel\.cache\build\S7-ANDROID\`: see "APK" below.

## APK

Built from `b5d16d3` with `powershell -ExecutionPolicy Bypass -File apps\mobile\plugins\build-apk.ps1 -Clean` (`GRADLE_OPTS=-Dorg.gradle.daemon=false`) → `BUILD SUCCESSFUL in 2m 6s`. With a lingering Gradle daemon the script's output pipe stays open after a successful build.

| File | Bytes | SHA-256 | Note |
|---|---|---|---|
| `remiel-debug.apk` | 93805358 | `efbd70e1984ad7ae6c297cff609007000d48dc52785fa18fff324f1bfc8894af` | device artifact; `apksigner verify` (debug cert) and `zipalign -c -P 16` pass; arm64-v8a, targetSdk 36 |
| `remiel-debug.prev.apk` | 89330204 | `d5a0efa7ddf9275ddea7ab0a6e14c886d060ba0f85c05227631743645ebb6af0` | S7 build of 2026-11-29 |
| `remiel-release-unsigned.apk` | 92380112 | `bc9a15c8b2d57183896d5458b095260e99a9b86cc026e6f55e4adcb970edbd41` | same assets, `gradlew :app:assembleRelease`; not installable |

An intermediate debug build `fde912fd...` (commit `34fcaa7`, before CORE-FIX) was in the cache from 01:21 to 01:42.

## Unfinished actions

- User device run: checklist 0, T1, T2, V, T5–T8 (about 45 min); T3, T4, T9–T12 optional. ADR-012 gate stays open until T6–T8.
- Not verified on a device: everything native (FGS, QuickJS in the product app, outbox, notifications and their language, permissions, ObdTransport SPP/BLE, SMS handoff, CellSignal) and the regional graph in Android WebView.
- No ELM327 adapter or car was used; adapter tests use `@remiel/vehicle`'s simulator behind a model of the Android plugin.
- UI nit, not changed: the vehicle screen's manual fuel field reuses the planner label "fuel at departure".
- `ObdTransportPlugin` runs calls on one thread, so `close` waits for a pending `readUntil` (up to the 5 s PID timeout).

## Next step

User runs the checklist; update the ADR-012 gate from the T6–T8 reports. Rebuild the APK if `apps/mobile` or a bundled package changes on master.

## Blockers

- No phone or emulator on this machine.

## CONTRACT_REQUEST

1. ANDROID owner of `contracts/mobile-bridge.ts`: add `language?: 'kk' | 'ru' | 'en'` to `MobileTripStart` (the app already sends it; `agent-checkin.ts` types it locally).
2. DATA-KB: rerun `node tools/data/kb/l10n_export.ts` and drop the notes for the fixed keys (`ui.cliff_camp`, `ui.psp_draft`, `ui.storageFailed`, `ui.simulatorAddress`, `android.trip_channel`). The export reads only `values/strings.xml`; `values-en` and `values-kk` need rows too.
3. REL: take the APK hash from "APK" below. A `tools/package/src/final-rebuild.ts --apk …/remiel-debug.apk` process was running at 01:28 while the cache held the earlier build `fde912fd…`; any package made from it is out of date.
4. Orchestrator / user: a signed release APK needs a release key that is not in the repository.

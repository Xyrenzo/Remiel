# S8 Mobile UI

## Current task

Resumed 2026-11-29 ~18:35 UTC+5 from master 49bcb75 on branch `agent/S8-UI-resume`. Mocks are replaced by real packages. **One merge dependency remains: this code needs CORE's `parse`/`model.buildEvaluation`/`model.graphRouter`/`calc.tripCalcRecords`, which were still only on `agent/S1-CORE` when this was committed (last verified against fe805cb).** Do not merge this branch into master before S1-CORE; after CORE lands run `git merge master` and the checks below.

## Changed files

- `apps/mobile/src/domain/`: `engine.ts` (new: core adapter, what-if, demo search zone), `assistant.ts` (@remiel/ai + calculator + citation records), `psp-provider.ts` (new: psp.ts DTOs), `telemetry.ts` (@remiel/predict), `sos.ts` (@remiel/core/sos), `trip.ts`, `check-in.ts`, `map.ts`; `fixture-assessment.ts` removed
- `apps/mobile/src/`: `bridge.ts` (new: mobile-bridge.ts plugins with web fallbacks), `services.ts`, `App.tsx`, `ui.tsx`, `styles.css`, `screens/*`, `i18n/*.json`, `data/practice-graph.geojson`, `tests/*`
- `apps/mobile/vite.config.ts` (optional asset packaging), `apps/mobile/package.json` (deps `@remiel/ai`, `@remiel/contracts`, `@remiel/predict`)

## Decisions

- The planner calls `risk.assessRecord` on `model.buildEvaluation`; what-if uses `counterfactual.counterfactuals` and each offered change is re-assessed through the app's own path before it is shown.
- Packaged road data is the fictional T-001 practice graph (copy of the AT-01 fixture), labelled as such. Users can load another `roads.geojson` in the planner. No real Mangystau routable graph is bundled (none was published).
- PMTiles and KB are not committed. Packaging: `REMIEL_PMTILES=<file> REMIEL_KB=<places.json> npm run build -w @remiel/mobile` copies them to `dist/tiles/mangystau.pmtiles` and `dist/kb/places.json`. Without KB the assistant refuses place questions.
- Check-in: empty simulator address = in-app demonstration (labelled); a private-network address = HTTP client for `apps/psp-server`. Public hosts are rejected. Native uses CapacitorHttp because the server sends no CORS headers; a plain browser on another origin cannot reach it.
- In the APK the check-in runs through the native `TripAgent` plugin (`domain/agent-checkin.ts`, matching `TripAgentPlugin.kt` on `t3/android-agent-resume` 9d1f1a3); the browser uses HTTP. The agent accepts the safety PIN only in RECOVERY_PENDING, and the UI says so.
- `MapCanvas.tsx` import header is identical to ANDROID's fix to keep that merge trivial (ANDROID edited a UI-owned file; keep the UI version of the rest).
- The traveller PSP API returns no search zone, so the map shows a zone only in the in-app demonstration (departure node as simulated fix + GRAPH `reachable`), labelled as such.
- The assistant uses calc part names without `:` because `@remiel/ai` `readCalculation` rejects them.

## Test results

Run with CORE's `packages/core/src` files from `agent/S1-CORE` fe805cb copied temporarily into the worktree (not committed):

- `npm run typecheck -w @remiel/mobile` → clean.
- `npm test -w @remiel/mobile` → 12/12 pass (includes real `apps/psp-server` round trips for both check-in providers; the native provider is tested against PREDICT's PspClient, not on a device).
- `REMIEL_PMTILES=C:/Users/kwezz/.t3/projects/remiel/.cache/build/geo/mangystau.pmtiles npm run build -w @remiel/mobile` → built; `node --test src/tests/offline.e2e.mjs` → 8/8 pass in installed Chrome at 360 px, no external requests, no page errors, no horizontal overflow in kk/ru/en. Cold start to level+reason+mitigation 1937 ms (scripted desktop run, not a phone or a human measurement).

Without the CORE files, typecheck fails only on the missing CORE exports.

## Unfinished actions

- `git merge master` after S1-CORE lands, rerun the three checks.
- Device run in the APK (ANDROID). Native paths (SMS, CellSignal, TripAgent OBD, CapacitorHttp) are not verified on a device.
- kk/ru texts are machine translated; human review pending.

## Next step

Merge master when CORE is there and rerun checks.

## Blockers

- CORE builder not yet on master (see Current task).

## CONTRACT_REQUEST

- ANDROID (answers S7 requests 2 and 3 of 5d77fc9): the UI now calls `TripAgent.start/command/getState` and reads `MobileCellSample`. `SmsHandoff.compose({ to: "", body })` is unchanged.
- ANDROID/REL: do NOT set `REMIEL_PMTILES` for APK builds. ANDROID already stages the basemap into generated assets, and a second copy in `dist/tiles` would duplicate the asset (not tested). The variable is only for browser builds.
- ANDROID: only the debug manifest allows cleartext. A release APK cannot reach an `http://` PSP simulator (CapacitorHttp or the native sender) without a network security config.
- DATA-KB/REL: provide `kb/places.json` (`AskKbPlace[]` or `{places}`) in the web build (`REMIEL_KB`).
- CORE: `apps/cli/src/ask.ts` emits `#route:<qid>` on a collision; `@remiel/ai` `readCalculation` rejects part names containing `:` (and requires exactly `#route` for `sunset_eta`), so such an answer would lose its calculation.
- PSP: expose `last_confirmed_fix`/`predicted_zone` to the trip owner if the app should show a server-computed zone.

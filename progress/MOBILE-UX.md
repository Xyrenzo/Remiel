# MOBILE-UX (mobile design, real data, device verification)

## Round 2 (agent/MOBILE-UX-2 from master aa9fa82, 2026-11-30 14:20–15:30 UTC+5)

### 1. Current task

Integrate the finished packages, verify on a device, build the APKs. Integration and builds are done. **The user's phone (BUWOJ75DI7NNOF7P) was never listed by `adb devices`**, so device checks ran on the local emulator `emulator-5554` (x86_64, Android 17 / API 37). Master ae137f3 (LLM-DEVICE-2) is merged.

### 2. Changed files

- Weather: `src/domain/weather.ts`(+test), `src/useTripWeather.ts`, `src/screens/WeatherCard.tsx`, engine method `preview`.
- Observed coverage: `src/domain/{signal-log,observed}.ts`(+`observed.test.ts`), `src/useSignalLog.ts`, `src/screens/SignalCard.tsx`, native `SignalLog.kt`, `CellSignalPlugin.kt`, `TripAgentService.kt`.
- Online answers: `src/domain/online.ts`, `src/screens/OnlineSettings.tsx`, `SecretStorePlugin.kt`, `features.app.json`, `Assistant.tsx`.
- Offline chat: route `#/chat` and the switch on the Ask tab (`App.tsx`); `src/llm/`, `OfflineChat.tsx` untouched.
- Fixes: `TileRangeClient.java`, `src/domain/agent-checkin.ts` (+ test variant), `Trip.tsx`, `MapScreen.tsx`, `MapCanvas.tsx`, `styles.css`.
- Build: `plugins/build-agent.mjs` (hard links), `android/app/build.gradle` (`-PremielAbi`, `-PremielIdSuffix`), `plugins/cdp.mjs` (`REMIEL_APP_ID`).
- `src/tests/offline.e2e.mjs`, i18n (en/ru/kk, kk/ru machine translated), `docs/screenshots/mobile-ux2-emu-*.png`.

### 3. Decisions

- **Weather**: refresh from Open-Meteo when online (at most hourly unless asked), forecasts of the last 6 routes kept. A fresh forecast fills empty fields; a stale forecast or ERA5 climatology applies only after a tap (packages/weather/README.md). Typed values win and can be reset; what-if never turns forecast values into typed ones.
- **PMTiles packaging**: all four archives stay in the APK, stored uncompressed, read by byte range. No hosting is allowed (protocol §7), the app must work offline right after install, no second copy in app storage, SHA-256 recorded in `tiles/archives.json`. Cost: APK about 540 MB. Slim build: `REMIEL_MAX_ARCHIVE_MB` (LLM-DEVICE used 12).
- **Observed coverage**: opt-in switch on the Trip tab; the open app and the trip service record. Airplane mode, no SIM and radio off are skipped; level from `SignalStrength.getLevel()`. Applied only to the app's copy of the graph, latest operator only; the risk screen says so.
- **Online answers**: off by default; the key is encrypted with the Android Keystore; offline answer first and as fallback.
- **Emulator build**: the arm64 build crashes on the x86_64 emulator inside translated code before any app library loads. `dumpsys dropbox` shows the same signature for a 03:01 build of this morning. `-PremielAbi=x86_64 -PremielIdSuffix=.emu` builds a native debug copy.

### Bugs found on the emulator and fixed

1. **Maps were blank on Android** (basemap, terrain, satellite; only overlays drew). Android WebView applies the `Range` header to the intercepted stream itself, so `TileRangeClient`'s pre-cut bytes failed for every range not starting at 0 (`TypeError: Failed to fetch`). It now returns a stream from byte 0 that ends at the range end; four probe ranges returned exact lengths and bytes equal to the file. Desktop e2e cannot see this (it uses its own HTTP server).
2. **A confirmed arrival showed "The simulator refused the request"** and then "Draft": the service ends a completed trip before the app's next status check. Server log showed `arrived … COMPLETED`.
3. After "Safety confirmed" the banner still said "Alert at … if not confirmed".
4. Signal samples had level 0 (taken from the cell list) and were unusable.
5. The map hid the check-in search-zone note unless a fresh assessment existed; the layer switcher was clipped at 360 px.

### 4. Test results (commit f4b0eb6 unless noted)

- `npm run typecheck` (root, at 8f6f5fa) → exit 0; mobile `tsc` at f4b0eb6 → exit 0.
- `npm test -w @remiel/mobile` → 97/97.
- `npm run test:e2e -w @remiel/mobile` with `REMIEL_TILES_DIR` → 12/12.
- `node --test --test-concurrency=1 "tests/**/*.test.ts"` (at 8f6f5fa; no CLI files changed later) → 61/61.
- `gradlew :app:lintDebug` → 0 errors, 30 warnings.
- Emulator (x86_64 debug copy): Aktau → Beket-Ata with a live forecast; 275.8 km, yellow (arrival after sunset + 1 preparation item), assess 366 ms; topo/terrain/satellite incl. over-zoom with no map errors; check-in armed against a local PSP server (127.0.0.1 via 10.0.2.2), trip service restored after a process kill, arrival → "Safety confirmed"; 1 road segment measured and drawn; SOS text; cited answer 551 ms; offline chat model list and LlmRuntime available; vehicle screen; Keystore save/read/delete with the key absent from web storage; kk/ru/en without overflow; crash buffer empty. Cold start 5.4 s. These are emulator figures.

APKs in `C:\Users\kwezz\.t3\projects\remiel\.cache\build\S7-ANDROID\` (arm64-v8a, built from f4b0eb6):

| File | Bytes | SHA-256 |
|---|---|---|
| `remiel-debug.apk` | 541240664 | `fcab48a5b81302a790fe6631b7a07e7b6ee8cd0feed5a2e83ebb2812b83fdff6` |
| `remiel-release-unsigned.apk` | 539755410 | `01b2227d9b58921a1d5082e07a5dbbc6a4dec41431b823075353c0ead201e092` |
| `remiel-release.apk` (signed v2+v3, cert `ab5b1966…63da77`, zipalign ok) | 539806221 | `39b43cf44f1691cbfb14855395d869955a45f5b2b45be740f24e65920639d8f4` |

### 5. Unfinished actions

- Run the final arm64 APKs on a real phone: install, launch, map layers, check-in start, signal log with a real SIM. They were not run on any arm64 device.
- Online answers against the live API (no key used).
- Offline model download and generation (LLM-DEVICE).
- Export of the signal log from the UI (package supports it; no button yet).

### 6. Next step

With the phone connected: `adb install -r remiel-debug.apk` (or the signed release), then `node plugins/cdp.mjs <script>` for the debug build.

### 7. Blockers

- Phone not connected (see §1).
- Disk: C: fell to 0.69 GB and the first APK build failed (`ENOSPC`). I deleted only git-ignored build output of this stream (this worktree and the old MOBILE-UX worktree). Space was later freed outside this stream (52 GB free at 15:11).

### 8. CONTRACT_REQUEST

- ORCH: confirm `apps/mobile/features.app.json` (`ai.online: true` offers the switch in the app; `config/features.json` stays `false` for the competition tools). Delete the file to hide the feature.
- ORCH/REL: the release package must expect an APK of about 540 MB.

---

## Round 1 (agent/MOBILE-UX)

## Current task

Started 2026-11-30 09:36 UTC+5 on `agent/MOBILE-UX` (from `t3/mobile-ux-polish` = master d4b7559, merged master 278e2f3 and `agent/MAP-TERRAIN` 5db05e9).
Goal: coherent, modern app on real data by default (docs/user_feedback_2026-11-30.md), verified on the user's phone (adb serial BUWOJ75DI7NNOF7P).
Status: redesign, real-data flow, risk briefing, map overlays and range-read archives are committed; first device build running.

## Changed files

- Design system: `apps/mobile/src/styles.css` (tokens: colour light/dark/"sun", type scale, spacing, radii, elevation; 48 px targets), `src/ui.tsx` (Icon, Stepper, Segmented, Sheet, Item, Tag, PoiBadge, EmptyState, Progress).
- Shell and screens: `src/App.tsx` (tabs Plan · Map · Trip · Ask · Vehicle, SOS pill and Settings in the top bar), `src/screens/{Plan,Risk,MapScreen,MapCanvas,Trip,Settings,Developer,Sos,Assistant,Vehicle,Telemetry}.tsx`. Removed `Planner.tsx`, `RouteMap.tsx`, `CheckIn.tsx`.
- Domain: `src/domain/{plan,briefing,route-facts,settings,poi,engine-host,engine-worker,engine-client}.ts` (new), `places.ts` (search, nearest node, place metadata), `engine.ts` (adds `facts`), `trip.ts` (`facts?`, demoTrip removed), `psp-provider.ts` (accepts 100.64.0.0/10 private VPN).
- Services: `src/services.ts` now a port over the engine worker (no practice region at runtime).
- Map data build: `plugins/map-layers.mjs` → `dist/map/{pois,areas}.geojson`; `vite.config.ts` (worker format es, `REMIEL_TILES_DIR`), `plugins/build-agent.mjs` (stages all `mangystau*.pmtiles` ≤ `REMIEL_MAX_ARCHIVE_MB` (700) + `tiles/archives.json`).
- Android: `android/app/src/main/java/kz/remiel/TileRangeClient.java` (HTTP Range for `https://localhost/_tiles/<name>.pmtiles` from uncompressed assets), `MainActivity.java` registers it.
- Device driver: `plugins/cdp.mjs` (Chrome DevTools over adb to the debug WebView; used for measurements and screenshots).
- Tests: `src/tests/offline.e2e.mjs` rewritten for the real-data journey; `src/tests/briefing.test.ts` (new); T-001 now only in `src/tests/t001.ts` + `src/tests/practice-graph.geojson`.
- i18n: ~150 new keys in en/ru/kk (kk/ru machine translated).
- Deps (apps/mobile): `lucide-react@1.70.0` (ISC), `@mapbox/maki@8.2.0` (CC0), `@rapideditor/temaki@5.13.0` (CC0).

## Decisions

- **Engine in a Web Worker** (`engine-worker.ts`): on the phone the old main-thread load froze the UI for 5.7 s (measured, see below). The worker owns the 66 MB graph; the page only gets plain results. Dense retrieval (native embedder) is proxied back to the page by message.
- **Real data by default**: the region loads at launch; start = GPS snapped to the nearest graph node (distance shown) or a KB place; destination = searchable KB places (names in kk/ru/en + aliases). Empty inputs stay `null` in the trip, so the record says "missing" instead of using invented values. Vehicle/party values are remembered from the last plan (localStorage), weather is never prefilled (WEATHER stream may later supply a forecast).
- **Risk presentation**: `briefing.ts` sorts the record's factors: `no_coverage_long`, `permit_required`, `sacred_site_rules` = preparation; the rest = hazards. The level label and record are unchanged (CLI bytes identical, `engine host` test). "Already in place" lines are derived only from input/record (water ≥ 5 L/person/day, 4WD, ≥ 2 vehicles, fuel range with no fuel_gap, arrival before computed sunset, drive ≤ 8 h, entered weather under thresholds). Unknown/inferred attributes are listed with km and source; nothing claims a road is suitable.
- **No-signal stretch** text uses the core coverage gap and the nearest KB landmark to its ends (e.g. "No signal for about 104.7 km between … and Beket-Ata"), tagged "estimated by a model" when the coverage is inferred.
- **Map**: MAP-TERRAIN style (`public/map/style-topo.json`) when present, Protomaps fallback otherwise; style sources rewritten to the packaged archives, missing archives' sources/layers dropped; their `orientation-*` layers replaced by Remiel markers (Maki/Temaki, one colour per category, legend sheet). Modes: topo / terrain (terrain-shade + contours) / satellite (hides terrain and landcover fills). Sparse terrain archives: empty tile → 404 so MapLibre over-zooms the parent. Copernicus distribution notice from `style.metadata` shown in the legend with attribution.
- **PMTiles on Android**: Capacitor's local server ignores Range; `TileRangeClient` serves byte ranges from the uncompressed APK asset, so no archive is read whole into memory (the old Blob path read the full 10.7 MB basemap; terrain drafts are 46 MB–1.3 GB).
- **PSP target**: no in-app simulation by default. Settings holds the server address; accepted: loopback, private LAN, and 100.64.0.0/10 (VPN, e.g. Tailscale to a VPS). Public hosts stay rejected (protocol §7, existing test). The in-app simulator is a Developer switch.
- **Developer section**: tap the version row 7× in Settings. Holds simulator, trip/graph import, raw records, network replay; vehicle replay mode is shown only in developer mode.

## Test results

- `npm run typecheck` (root) → exit 0.
- `npm test -w @remiel/mobile` → 30/30 before the new file; `node --test src/tests/briefing.test.ts` → 7/7.
- `npm run test:e2e` equivalent (`REMIEL_PMTILES=… npm run build` then `node --test src/tests/offline.e2e.mjs`) → 10/10 after test fixes (map tests rerun 4/4). Desktop: cold start to GPS start 2.2 s, regional assess 0.15 s.
- Phone baseline (old build b5d16d3-era APK, CDP): activity cold start 3.2 s; regional graph load 5.7 s on the UI thread; JS heap 304 MB; WebView renderer PSS 472 MB; assess 1.9 s → yellow.

## Unfinished actions

- Device run of the new APK (build running), screenshots to `docs/screenshots/`.
- Release build + signing (MAP-TERRAIN asked to hold formal release packaging until their final archive hashes).
- Root CLI tests (61/61) and Android lint after the build.

## Next step

Install debug APK, drive with `node plugins/cdp.mjs <script>`, measure startup/memory/FPS, check crash buffer.

## Blockers

- None yet. Hillshade draft is 1.3 GB (> 700 MB cap) and is not packaged until MAP-TERRAIN ships the optimized variant.

## CONTRACT_REQUEST

- MAP-TERRAIN: Remiel hides `orientation-pois`/`orientation-poi-labels` (replaced by its own markers from `data/geo/poi_*` + KB); please keep layer ids `terrain-shade`, `contour-lines`, `contour-labels`, `satellite-imagery` stable.

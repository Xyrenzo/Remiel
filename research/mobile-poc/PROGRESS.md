# MOB-PoC progress (resume-safe checklist)

Updated: 2026-11-29 13:31 (UTC+5, system clock). Rule: update this file after every completed step.

## Environment
- [x] JDK 21 — FOUND 2026-11-29 13:25: Oracle JDK 21.0.12.1 at `C:\Program Files\Java\jdk-21.0.12.1` (User JAVA_HOME). Earlier: NOT FOUND at 22:14 (JAVA_HOME empty, `C:\Program Files\Eclipse Adoptium` missing; PATH java = 1.8.0_401, unusable)
- [ ] Android SDK — STILL NOT FOUND 2026-11-29 13:25 (no `%LOCALAPPDATA%\Android\Sdk`, no ANDROID_HOME/ANDROID_SDK_ROOT). Earlier: NOT FOUND at 22:14 (`%LOCALAPPDATA%\Android\Sdk` missing, ANDROID_HOME empty, no adb)
- [x] Node deps installed (`node_modules`, Capacitor 8.6.3, vite 8.4.0/rolldown)

## Existing state found on resume (from killed run)
- [x] Capacitor project, `capacitor.config.json` (appId kz.remiel.mobilepoc), android/ platform added + synced once
- [x] Web checks: `src/checks.ts` (2,3,4,5a,5b,6,7,8,9-old-bg-geolocation,11), `src/ai.ts` (10a/10b), `src/log.ts` (JSON log + persist), `src/main.ts` (buttons, share)
- [x] `CellSignalPlugin.kt` (check 6)
- [x] Bundled e5-small q8 (`public/models/Xenova/multilingual-e5-small`), `public/tiles/range-test.pmtiles` (+ expected.json)
- [x] `scripts/check-offline-bundle.mjs` → `offline-bundle-report.json` (0 non-allowlisted URLs)
- [x] (was missing, now written) `BtClassicPlugin.kt`, `OrtEmbedPlugin.kt`, registration in MainActivity, manifest permissions

## Work items
- [x] A. Kotlin: BtClassicPlugin, OrtEmbedPlugin, SmsHandoffPlugin (smsto:), MainActivity registers 6 local plugins, manifest perms + FGS service + <queries>; KGP 2.2.20 -> 2.4.21 (quickjs-kt 1.0.19 metadata), abiFilters arm64-v8a only, overrideLibrary com.llamatik (minSdk 26)
- [x] B. Check 9: `TripAgentService.kt` (FGS location, PARTIAL_WAKE_LOCK, GPS_PROVIDER, net sampler, QuickJS step, state.json atomic, SQLite outbox, notify) + `TripAgentPlugin.kt` (start/stop/getState/parity, event agentState) + `scripts/build-agent-bundle.mjs` (rolldown IIFE from r4b psp.ts, Node parity d4c7862e495fc61c OK) + `src/agent.ts` + panel in index.html
- [x] C. Check 10c: `LlmRuntimePlugin.kt` over llamatik 1.10.1 (status/load/complete/abort/unload) + button 10c (code only, not compiled yet)
- [x] D. `npm run sync` OK at 22:12: tsc clean, 22 files 163.0 MB, 0 non-allowlisted URLs, cap sync 0.37 s (11 npm plugins)
- [ ] E. `gradlew assembleDebug` — BLOCKED: JDK 21 + SDK still missing at 22:14. Ready: `scripts/build-apk.ps1` (auto-detect, local.properties, timings -> apk-build-report.json)
- [ ] F. Device run (if `adb devices` shows a phone) → pull results JSON
- [x] G. `docs/research/R6_mobile_poc.md` (RU) draft written 22:20 (build + device rows pending)
- [x] Extra (desktop, 22:14): T-001 via linked `@safetrip/core` (symlink, no copy) = 120; rolldown agent bundle parity in Node = d4c7862e495fc61c; only other JDK on disk = Android Studio JBR 25.0.3 (forbidden)
- [x] 22:18 static Kotlin review pass (fixed nullable Boolean putExtra); manifest merge vs plugin manifests checked (BLUETOOTH_SCAN flags merge OK, no conflicting attrs)
- [x] (cancelled by T3 server restart overnight) 22:18 waiting: background poller `b4t5l3cyt` (30 s interval, 60 min) for `C:\Program Files\Eclipse Adoptium\jdk-21*` + `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe` + platforms/android-36|licenses. When ready: `powershell -ExecutionPolicy Bypass -File scripts\build-apk.ps1`
- [x] 13:28 `gradlew help` (JDK 21, no SDK): BUILD SUCCESSFUL 2m45s incl. wrapper download — all 13 projects configure with AGP 8.13.0 + KGP 2.4.21 (warning only: KGP says Gradle 8.14.3 deprecated)
- [x] 13:29 `:app:dependencies debugRuntimeClasspath`: BUILD SUCCESSFUL 15s, 0 unresolved; quickjs-kt 1.0.19, llamatik 1.10.1, ORT 1.32.0, coroutines-android 1.11.0, stdlib 2.4.21
- [ ] 13:30 `:app:compileDebugKotlin`: FAILED (expected) `SDK location not found` -> waits for Android SDK

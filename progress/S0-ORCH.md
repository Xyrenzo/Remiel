# S0 Orchestrator — progress

## Current task
29.11 13:45 G0 approved by user. Wave 1 launch (CORE, RISK, GRAPH, QA, DATA-GEO, DATA-KB, AI, PSP, ANDROID, UI). Wave 2 ~15:00 (PREDICT, VEHICLE, REL).

## Decisions
- ADR-005 revised: literal insufficient_data for competition output (user decision); internal three-valued logic kept.
- Schedule recomputed (implementation_plan §3): I1 18:00, I2 23:00, freeze 01:00.
- Contracts: one file per area, owner per file (packages/contracts/README.md); orchestrator reviews/merges.
- Model distribution: docs/agent_assignments.md §4.

## Running tasks (delegate taskId suffix after "delegate-task%3A"; full id prefix node:delegated-task:command%3Amcp%3A702ef34f-148b-4321-a677-7aa71da85bd3%3Adelegate-task%3A)
| Stream | Provider/model | taskId suffix | worktree branch |
|---|---|---|---|
| S1 CORE | Claude Opus 5.5 high | 646f54e6-31c1-43e1-8023-5a7be7395053 | agent/core |
| S4 RISK | Codex gpt-6.2-sol high | a5aee5b0-eff3-499f-89a1-b6dc0637ca6c | agent/risk |
| S2 GRAPH | Codex gpt-6.2-sol high | ccbe7b32-a846-4875-b7c0-ef26515b4679 | agent/graph |
| S12 QA | Claude Sonnet 5.5 high | 95798471-0248-4dde-86ab-c4445d52bc4c | agent/qa |
| S5a DATA-GEO | Codex gpt-6.2-sol high | 459bc6a7-e401-4fa2-8cca-58bd0fc06d31 | agent/data-geo |
| S5b DATA-KB | Claude Sonnet 5.5 high | 588e799e-3b90-45f1-b635-17278ba62aca | agent/data-kb |
| S6 AI | Codex gpt-6.2-sol high | b2a15972-d005-4cef-9ef1-1983f7550a94 | agent/ai |
| S11 PSP | Codex gpt-6.2-sol high | fb1bd5bc-6538-425c-8870-a2c88ebdc68d | agent/psp |
| S7 ANDROID | Codex gpt-6.2-sol high | 506469e9-83f9-4ffa-9dca-53968e5b1236 | agent/android |
| S8 UI | Codex gpt-6.2-sol high | 7cbf9b1b-e048-4bed-81f8-964ffd6c9372 | agent/ui |
| S10 PREDICT | Codex gpt-6.2-sol high | 024fae4a-0396-4f99-bf84-21ba1cbe8056 | agent/predict |
| S13 REL | Claude Sonnet 5.5 medium | 393da8f2-8911-436d-8bf7-e268f01a07f7 (prefix 702ef34f…) | agent/rel |
| MOB-PoC | Claude Opus (28.11, prefix 0dc7b70f…) | 15213caf-5485-47b3-912b-772d581bc407 | shared checkout, research/mobile-poc — blocked on Android SDK |
| BMSSP | Claude Opus (28.11, prefix 0dc7b70f…) | 889fd0f6-f46c-438f-a1a0-a8ac754c0253 | shared checkout, research/bmssp — final ~16:00 |
Not started: S9 VEHICLE (planned ~16:00, Codex medium, port research/obd-probe → packages/vehicle).
All wave-1 agents report by 18:30 and get follow-up tasks.

## Next step
Merge first contract commits (competition.ts from CORE) into master; launch wave 2.

## Blockers
- Android SDK not installed (user). Android Studio 2026.1.4 present, SDK not configured.

## 15:30 restart after thread stop (all delegates were cancelled by parent stop; Codex quota exhausted)
- WIP-checkpoint commits made in all 12 worktrees; all branches merged to master (0e6e95a). BMSSP final committed. Core: 27 test failures (RISK vs CORE model) — RISK resume fixes.
- Running on Claude (prefix node:delegated-task:command%3Amcp%3Af4b840c0-2f98-455b-9138-1063330d341f%3Adelegate-task%3A):
  S1 CORE Opus aa5faae0-32ce-4511-963e-e39d22683bb6 · S4 RISK Opus e8aa840a-3b10-4fc7-a166-515e6e2fd1a4 · S2 GRAPH Sonnet 59e5ffc1-5a7c-48c4-a3bc-d7b92420e1ec · S7 ANDROID Sonnet afc8fb32-47df-49d7-ab6d-5e44bffa8629 · S8 UI Sonnet 2894ede5-1b1e-4c60-a580-b9078a515929
- Waiting for Codex quota (resume from progress files on fresh master worktree): S5a DATA-GEO, S6 AI, S11 PSP, S10 PREDICT, S9 VEHICLE (new). Claude when capacity frees: S12 QA, S5b DATA-KB, S13 REL.
- Recovery rule: on any stop → WIP-commit sweep of worktrees, merge, relaunch "RESUMING" prompts from progress files.

## 18:25 restart 2 (Claude 5h limit hit ~15:35, reset 18:20; resumed agents committed nothing in that window)
- Sweep: WIP commits from RISK/UI resumes merged → master e95bf2b. Core still 81 TS errors / 27 failing tests.
- Running (prefix node:delegated-task:command%3Amcp%3Ad4475310-021b-4d0b-8a7b-babb1e0feb11%3Adelegate-task%3A):
  Claude: CORE Opus 952afe71 · RISK Sonnet 07042736 · ANDROID Sonnet 4d602f8a
  Codex (quota probe): GRAPH 0a803a15 · DATA-GEO e4a7ffdb · AI 26ae000e · PSP 2a3aa109 · PREDICT d3de6ac7
- Queued: UI, QA, DATA-KB, REL, VEHICLE (start as capacity frees). Reports due 22:30.

## Restart 30.11 00:30 (after Claude/Codex limits)
- WIP-swept 4 worktrees; merged KB (t3/build-kb-place-data), VEHICLE, PSP reachability, PREDICT-resume, AI (t3/3b1a2059), QA (t3/d38e4048), REL (t3/prepare-offline-release), MOBILE-INT. wire.ts conflict → kept master (extension payload superset).
- Fixes by orchestrator: AT-11-en (password/Wi-Fi → private, abstain) 4bc04a3; CLI default graph incl. data/geo/roads.geojson[.gz] 79da218.
- Verified at 79da218: typecheck 0; packages 233/233; root tests 58/58; val eval assess macro-F1 1.0, 0.12 s/trip on region graph (121,591 edges); ask mean kk .59 ru .44 en .37, refusal P .41 R .96.
- Running: S6-AI ask quality (Sonnet, train-only), MOBILE-INT-2 vehicle screen + APK (Sonnet), S13-REL-2 Docker smoke + strict package (Sonnet), S5b-KB-2 review sheets + l10n (Sonnet), S12-QA-2 compliance (Codex).
- 01:00 merged S5b-KB-2 (review sheets, l10n, UNESCO fixes; KB 349 records), S6-AI-ask (val ask kk .70 ru .81 en .67, no -2), S10-PREDICT-3 (restart + grace e2e). Orchestrator l10n P1 fixes in mitigations/templates.
- Deadline extended to 2026-12-01 12:00: freeze 30.11 18:00, verification 23:00, release 01.12 06:00, submission 11:00. User will handle hosting/files.
- Launched CORE-FIX (Codex high: turn restrictions, counterfactual cap, 4WD/unknown honesty, fuel summary l10n) and S6-AI-2 (Sonnet: dense + LLM, train-only).
- 01:15 merged S12-QA-2 (compliance_status.md: 28 pass / 21 partial / 3 fail; 3 TODO ask regressions in tests/contract → queue for S6-AI after round 2). Current master val ask auto-score kk .70 ru .81 en .67; needs re-adjudication after AI-2.
- 01:15 MOBILE-INT-2 died (network ENOTFOUND); WIP committed on agent/MOBILE-INT-2 (29 files: Vehicle screen, OBD policy, bundled graph/places, tests); relaunched as MOBILE-INT-3 (Sonnet). From now on: no Co-Authored-By trailers (user request); condense history before user push (.cache/condense-history.sh, dry run preview/clean-history OK).
- 01:20 S13-REL-2 died (network); its commits d142c25+f6e0adb merged (7738339); relaunched S13-REL-3 (Sonnet): progress update, Docker rerun with 10 GB VM, strict package, final-rebuild checklist.
- 01:35 merged CORE-FIX (78/80 turn restrictions opt-in nav only; departure shifts capped to same-date daylight; inferred/unknown labels in summaries; fuel 80% text kk/ru/en). Checks: typecheck 0, core 97, cli 6, ai 12, mobile 16, root 58 (+3 todo).
- 01:45 merged S13-REL-3 (Docker re-measured on 10 GB VM, strict trial package verify OK, final-rebuild.ts). Risk: single-trip assess 2.9-4.8 s under load on host, 5.6-9.8 s in 4/24 Docker runs under load → launched CORE-PERF (Codex high), byte-identical outputs required. QA results in tools/eval/results stale → rerun QA after AI-2 + CORE-PERF.
- 02:00 merged MOBILE-INT-3 (vehicle screen, offline real data, l10n P1, values-kk/en, checklist 48 min). APK debug efbd70e1… 93,805,358 B; release-unsigned bc9a15c8…. Orchestrator: MobileTripStart.language contract + typed send. Waiting: user device tests; decision on release signing key.
- 02:15 merged CORE-PERF: single-trip cold start ~1.0 s host (was 1.5-4.8), Docker 4-CPU loaded median 1.57 s, max 1.67 s; outputs byte-identical. All checks green.
- 02:30 merged S6-AI-2 (BGE-M3 dense intent fallback thr .62/.07 + off-topic class; precomputed intent vectors → Docker cold question 4.5-5.3 s (was 16.6-17.5); e5 no threshold; ai.llm stays false: Qwen paraphrase not grounded enough). Val unchanged .70/.81/.67, no -2. Launched S6-AI-3 (3 QA todos, CLI onRuntimeError, KB description refusals, train/own sets only) and S5b-KB-3 l10n export refresh (Codex). Next: after AI-3 → APK rebuild, REL final rebuild, QA re-adjudication.
- 02:45 merged S5b-KB-3 (l10n export 466 rows incl. Android, notes refreshed).
- 03:00 merged S6-AI-3 (credentials/personal_data/road_conditions refusals; 3 QA todos pass → root 61/61; CLI dense warning; val ask 61/81, 0 -2, kb 19/39). Orchestrator: l10n export of new refusal types. Launched S12-QA-3 (Codex high): freeze new held-out 'test' split first, then re-adjudicate val, write val_kb_diagnosis.md → val becomes dev for S6-AI round 4.
- 03:30 QA-3 died (provider 400) after freezing test split (9d292f3) + val_kb_diagnosis.md; WIP committed and merged (7dd50c9). Test baseline keyword 40/63, 0 -2. Launched S6-AI-4 (val = dev, test held out). Pending later: QA-4 finish item-level adjudication (scorer credits generic refusals) + compliance_status refresh after AI-4.
- 09:40 user feedback (docs/user_feedback_2026-11-30.md): launched MOBILE-UX (Opus), MAP-TERRAIN, WEATHER, COVERAGE (Codex), S6-AI-5 (Sonnet: round 4 + online LLM). OpenCelliD MCC 401 downloaded to .cache/opencellid/401.csv.gz (token in T3 secrets file, not in repo). Release crash fixed 20935b3.
- 10:00 user: don't target own phone; key AI requirement = downloadable on-device LLM for offline prompts. Launched LLM-DEVICE (Sonnet): model eval (Gemma 3 4B / 3n / Qwen3-4B/1.7B / Llama 3.2 3B / Phi-4-mini), in-app downloader with SHA-256, offline chat screen in apps/mobile/src/llm + screens/OfflineChat.tsx.
- 10:20 merged WEATHER (@remiel/weather: Open-Meteo route forecast + 72h rain, 6h staleness, ERA5 1991-2020 climatology 20 KB). UI wiring pending in MOBILE-UX (branched before; needs git merge master).
- 10:40 merged COVERAGE r1 (32 OSM masts + DEM shadowing; Aktau→Beket-Ata modelled coverage 22.3→23.6%, honest low confidence; OpenCelliD 0 records). Launched COVERAGE-2: cited official tower/coverage reports + on-device observed-signal layer.
- 11:00 COVERAGE-2 died (Codex 400); WIP committed on agent/COVERAGE-2; relaunched as COVERAGE-3.
- 10:08 (earlier log times 10:40/11:00 were estimates, real ~10:00) MAP-TERRAIN died (Codex 400) after hillshade 1.30 GB + contours 47 MB; satellite crashed on PNG WMS response; WIP 1fc4194; relaunched MAP-TERRAIN-2 on Claude Sonnet. COVERAGE-3 moved to Claude Sonnet after 2 Codex 400s. Codex currently unreliable (400 Bad Request).
- 10:19 merged S6-AI-5: val 81/81 (now dev), held-out test 41/63 keyword, 43/63 dense, 0 -2; online-llm entry (@remiel/ai/online-llm, haiku, strict evidence check). Added ai.online flag. UI wiring of weather/online/coverage/terrain/LLM chat pending → MOBILE-UX follow-up.
- 10:25 merged COVERAGE-3: 37 cited operator/akimat reports (Beket-Ata 4G, Man-Ata Kcell 4G); route % unchanged (Aktau→Beket-Ata 23.6%), 16.4 km de-flagged region-wide; packages/coverage observed-signal layer. Graph sha 31dbab27…. val_freeze pins old graph hash → QA.
- 10:31 merged MAP-TERRAIN-2: hillshade 326 MB, contours 47 MB, satellite 2016 74 MB (z6-12 region, z13-14 at 11 sites), style-topo.json valid; EOX licence ambiguity for redistribution documented. UI wiring pending in MOBILE-UX.
- 14:20 MOBILE-UX (Opus) and LLM-DEVICE hit Claude 5h limit (~13:50 reset); WIP saved, both merged (aa9fa82; mobile 86 tests, all green). Relaunched MOBILE-UX-2 (Sonnet: wire weather/terrain/coverage/online/chat, device verify, APKs) and LLM-DEVICE-2 (Codex: model table, manager+chat e2e, APK in .cache/build/LLM-DEVICE).
- 14:51 merged LLM-DEVICE-2 (default Gemma 4 E2B Q4_K_M 3.1 GB, light Qwen3.5 2B 1.3 GB, Apache-2.0; APK .cache/build/LLM-DEVICE/remiel-debug.apk d8110f7c…). DISK was 3.6 GB free → removed 58 merged clean agent worktrees (branches kept) → 53 GB free. Kept MOBILE-UX-2 + MAP-TERRAIN (terrain venv) worktrees.
- 15:23 merged MOBILE-UX-2 (weather, terrain/satellite layers, observed signal, online key in Keystore, chat route; 5 bugs fixed incl. blank Android map; APK ~540 MB with maps inside). Verified on x86 emulator only — phone not connected. Next: user phone test; polish wording ('competition level' shown to users).
- 19:27 merged user's frontend design pass from C:/Users/kwezz/gitrepos/huh/remiel (based on 6a08b3f): icon, Golos Text (OFL), back nav, restyle (eff0f74). Launched SEARCH (fuzzy place matching for picker + gazetteer fallback) and S12-QA-4 (compliance refresh vs ТЗ). After both: rebuild APKs, final report to user.
- 19:37 merged S12-QA-4 compliance refresh (ci 382/383 → fixed predict test c3f0ffd). Launched S13-REL-docs (THIRD_PARTY incl. AI tools per ТЗ l.232, README metrics, SUBMISSION TODOs, freeze re-pin, release checklist). SEARCH running. Note: ТЗ requires listing AI tools (Claude Code, Codex) — told user.
- 19:46 merged SEARCH (fuzzy matcher @remiel/ai/fuzzy; picker 'did you mean'; gazetteer sound-link fallback; −2=0; test 41/63 kw, 43/63 dense). Found: 'из Актау в Бочиру' routes to Aktau (wrong) → launched S6-AI-6 (destination resolution, no 0-km routes, name origin/destination in answers). REL-docs running.
- 19:48 merged S13-REL-docs (THIRD_PARTY rewrite incl. AI tools, README, SUBMISSION TODO(user)/TODO(release), freeze re-pins, release checklist; ci 407/407). Condense order proposed: condense → build from clean history → SUBMISSION commit → user push.
- 20:12 merged S6-AI-6 (route destination, no 0-km, named ends; test 43/63, −2=0). Built APKs from 38085c5: debug 7db56eff… 544.8 MB, release signed d589eab1… 539.9 MB. Phone not connected → no device smoke. Launched S13-REL-4 rehearsal (Docker rebuild/smoke/val, package).
- 20:33 phone test of 38085c5 release: launch OK, fuzzy search 'Bochira' → Бозжыра OK; UI bugs in light theme (date field black, active tab label white) + tab bar over keyboard. User: offline LLM 0.1 tok/s on 3.8 GB phone (memory). Launched MOBILE-FIX (mini LLM tier + memory guard + measured on phone + UI bugs + APKs).
- 20:39 user: cited answers too weak. CLI check: pipeline works (Bozzhyra/Beket-Ata/fuel OK) but KB thin → abstains on fee/permit/lodging/coverage/access/height/emergency phone. Launched KB-ENRICH (Wikipedia/Wikivoyage CC BY-SA + official sources + derived DEM/graph/coverage/POI facts + intents; −2=0). Running: S13-REL-4, MOBILE-FIX, KB-ENRICH.
- 20:49 merged S13-REL-4 rehearsal (FINAL REBUILD OK; package 1.80 GB counted, archive 1.47 GB; Docker val byte-identical; cold BGE-M3 ask >15 s in 11/45 on busy machine). Decision: default Docker = plain keyword build unless idle cold BGE asks ≤8 s. Disk 17 GB free.
- 01:02 Claude back. MOBILE-FIX + KB-ENRICH (finished by Codex) merged on master; fixed mobile real-data test for cited etiquette; THIRD_PARTY: Wikipedia/Wikivoyage, Qwen3.5 0.8B. Tourist questions 12/14 answered (was 6/14). APKs from 1719ced: debug c7f18358…, release signed 2257a4b5….

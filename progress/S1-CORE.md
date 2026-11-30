# S1 CORE — progress

Branch `agent/S1-CORE` (worktree t3-8af030f9…, from master e95bf2b, master 49bcb75 merged). Last update 29.11 18:55 UTC+5.

## Current task
assess + ask + sos CLI DONE and green on all QA suites. Remaining: polish, keep in sync with master, final report.

## Changed files
- packages/contracts/src/competition.ts (v1), packages/contracts/schemas/*.schema.json (earlier, d2ab009)
- packages/core/src/num, time, sun, calc, config (+ tests), parse/{index,util,graph,trip}.ts (+ parse.test.ts),
  model/{types,index,router,graph-router,build}.ts (+ build.test.ts)
- apps/cli/{package.json,tsconfig.json}, apps/cli/src/{main,commands,assess,ask,io,jsonl,kbrules,index}.ts,
  apps/cli/test/{cli.test.ts,parity-bundle.ts}
- progress/S1-CORE.md

## Decisions
- Units: ns (`Ns`), nano-km (`Nkm`), other decimals `Nano`, ratios bigint `Ratio`. Instants relative to the trip origin (first valid start_at).
- Router: GRAPH `routing.graphRouter` (re-exported as `model.graphRouter`, default of `buildEvaluation`); CORE `fallbackRouter` kept for differential tests.
- F-01: absent collection key = none (`defaulted`), explicit `null` = issue → insufficient_data (RISK mandatory). RISK request honoured.
- Unknown node / unreachable leg → InputIssue `days[i].nodes[j]` + warning (`node_not_in_graph`/`route_unreachable`); unknown legs omitted from `segments` (warning `segment_unknown`).
- S12 ambiguities, documented in model/build.ts header: (1) stop at the day's start node applies only if revisited (warning `stop_at_day_start`); (2) node ending day N and starting N+1 = one sacred visit; (3) station at trip start → full tank + warning; (4) input night windows used as given; (5) one permit hit per (zone, day).
- Stops DEF-17 at the first arrival at the node that day (intermediate nodes too); unmatched → `stop_not_on_path`.
- Weather DEF-12 edge → segment → day → trip; explicit null at the first layer having the key → unknown at that path.
- Output: ASSESS/ANSWER key order, `JSON.stringify`, `\n`, no BOM, atomic rename. Calc sidecar `<out>.calc.jsonl`: per trip route, fuel, coverage, water, sun; ask: route (sunset/route ETA), risk, nearest_*; on conflict part `<part>:<qid>`.
- Record assembly: CLI uses `risk.assessCompetitionRisk` (+ own segments/warnings incl. DEF-07 `edge_flag_defaulted` for edges on the path, `parse_error`, `trip_id_duplicate`); policy via `risk.missingPolicyFromConfig` (RISK request); `hasSacredRules` from KB `fields.rules` (RISK request).
- ask: `@remiel/ai answerQuestions` (`mode: competition`), CORE calculator for sunset_eta / route_howto / nearest_fuel|medical|water / trip_risk. Without `context.now` the ETA uses the trip's own schedule. Nearest fuel = trip's available stations (ТЗ L72), else KB places by type with graph node. `ai.dense` → BGE-M3 ONNX via `@remiel/ai-runtime/node` if the model dir exists (REMIEL_MODELS_DIR, <root>/models, <root>/.cache/models), optional `data/kb/dense_index.bge-m3.json`; any failure → lexical + warning. `--no-dense` disables.
- Paths: root = REMIEL_ROOT | REMIEL_HOME | nearest ancestor with config/features.json; data = REMIEL_DATA_DIR | <root>/data; KB `data/kb/places.jsonl` or `--kb`; default graph `geo/roads.geojson` (cwd, then root); trips for ask: `--trips` or `trips*.jsonl` next to the questions file.
- sos: `safetrip sos --description … [--coordinates lon,lat] [--people] [--vehicle] [--water-l] [--checkin-at] [--lang] [--trip-id] [--input req.json] [--out]` → RISK `sos.buildSos`; exit 3 = needs_coordinates.
- Headless fs-free API `@remiel/cli` (`apps/cli/src/index.ts`): `assessJsonl(trips, roads, {mitigationsCsv, placesJsonl})`, `askJsonl(...)`, `*WithCalc` variants — same code path as the CLI, for UI/ANDROID parity.
- Perf: parseGraph hoisted constant key set: 359k-edge synthetic graph 43 s → 2.6 s.
- Local dev only: worktree `node_modules` = junctions (@remiel/* → this worktree; typescript, @types, fast-check, onnxruntime-*, @huggingface, node-llama-cpp → main repo). Not committed.

## Test results (29.11 18:50)
- `node --test "src/**/*.test.ts"` in packages/core → 90 pass / 0 fail (incl. RISK, GRAPH after master merge).
- `node --test "test/**/*.test.ts"` in apps/cli → 6 pass (T-001 assess, determinism + flag isolation, parse_error line, usage errors, sos, Q-001 ask).
- `node --test tests/acceptance/acceptance.test.ts` → 42 / 42; `tests/contract` → 11 / 11; `tests/isolation` → 2 / 2 (18:35 run).
- `REMIEL_MOBILE_BUNDLE=apps/cli/test/parity-bundle.ts node --test tests/parity/parity.test.ts` → 1 pass (headless == CLI bytes on every assess fixture).
- `python tools/eval/evaluate.py --split val --skip ask` → macro-F1(level) 1.0, micro-F1(factors) 1.0 (48 tp), segments ≤10 % 56/56, reproducible=True, 0.018 s/trip. Train: 1.0 / 1.0, 104/104 segments, reproducible. (Synthetic team data, not a product claim.)
- Q-001 via CLI: "Расчётное прибытие в 16:00, закат в 17:00. Прибытие до заката. Запас времени — 60 мин." cites `calc:T-001#route` (sidecar margin_min 60).
- Synthetic 358,800-edge graph (110 MB), 100 trips: 13.6 s wall total, byte-identical reruns. Single trip on that graph ≈ JSON 1.8 s + parse 2.6 s + CSR 2.4 s (GRAPH) → OK for NF-03 (5 s/trip batch average) on realistic sizes; very large graphs with 1 trip would be tight.
- `tsc -p packages/core` and `tsc -p apps/cli` → 0 errors.

## Unfinished actions
- Ask eval: `tools/eval/evaluate.py --skip assess` has no ask set on master yet (QA), KB `data/kb/places.jsonl` not on master (DATA-KB).
- Real region graph `geo/roads.geojson` not built yet (DATA-GEO) → timing on the real graph pending.

## Next step
Merge master when DATA-KB / DATA-GEO / QA publish; re-run ask eval + real-graph timing; final report.

## Blockers
_none_ for CORE. Waiting on data: `data/kb/places.jsonl` (S5b), `geo/roads.geojson` (S5a), ask eval set (S12).

## CONTRACT_REQUEST
- S13 REL: Docker entry `node apps/cli/src/main.ts` (bin `safetrip`/`remiel`), set REMIEL_ROOT=/app, REMIEL_DATA_DIR=/app/data, REMIEL_MODELS_DIR=/app/models (expects `Xenova/bge-m3/onnx/model_quantized.onnx` + tokenizer files below it), `geo/roads.geojson` under /app or cwd. Runtime deps: @remiel/{contracts,core,ai,ai-runtime} + onnxruntime-node, @huggingface/tokenizers.
- S8 UI / S7 ANDROID: use `@remiel/cli` headless API (`assessJsonl`/`askJsonl`, fs-free) with bundled `data/mitigations.csv` text and KB text for byte parity (tests/parity).
- S6 AI: optional prebuilt dense index file `data/kb/dense_index.bge-m3.json` (DenseIndex JSON) would avoid embedding the KB at every ask run.

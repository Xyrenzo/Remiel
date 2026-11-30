# CORE-FIX

## Current task

Routing, daylight counterfactual, provenance and fuel localization follow-ups are implemented on `agent/CORE-FIX` from `8319c3b`.

## Changed files

- `packages/core/src/counterfactual/changes.ts` and `changes.test.ts`
- `packages/core/src/routing/{navigation.ts,navigation.test.ts,turns.ts,index.ts,README.md}`, `packages/core/src/model/{build,router,types}.ts`, `packages/core/src/counterfactual/routes.ts`
- `packages/core/src/parse/{graph,index,provenance}.ts`, `packages/core/src/graph/road.ts`, `packages/core/src/risk/{factors,record,assess.test}.ts`, `packages/core/src/i18n/summary.ts`
- `config/navigation.json`, `apps/mobile/src/{domain/engine.ts,services.ts,tests/engine.test.ts}`, `tools/data/{geo/README.md,kb/l10n_export.ts}`

## Decisions

- A departure counterfactual must keep every start in the same UTC+5 date and inside the daylight window at its departure node. If a required shift exceeds that window or sunrise/sunset cannot be established, omit the departure candidate. The candidate still passes through the complete assessment.
- ТЗ §4.1 and §5 define shortest paths over directed edges with an edge-ID tie break. Navigation matches OSM relations to directed edge sequences, retains the approach across waypoints within a day and uses the mobile opt-in in `config/navigation.json`.
- The regional sidecar has 80 relations. The routing smoke test found 78 applicable and two without a matching directed transition. Relation 7294314 has no matching approach and 7294367 has no matching exit. Via-way relation 21401364 is applied and was checked on the regional graph. Conditional and vehicle-specific relations are outside the supported subset and were absent from this sidecar.
- Compact and inline provenance now qualify factor evidence and summary text. The jury booleans still drive the same ADR-005 literal rules. The CSR and mobile presentation use provenance for unknown and inferred attributes. Grade4 alone has no sourced 4WD requirement.
- Both regular fuel summaries state the interval, available range and 80% cutoff in kk, ru and en. The competition output uses the established fuel templates because ТЗ §5.1 and the golden fixture prescribe specific wording for T-001.

## Test results

- `node --test packages/core/src/counterfactual/changes.test.ts` — 8 passed.
- `npm test -w @remiel/core` — 97 passed.
- `npm run typecheck` — exit 0.
- `npm test -w @remiel/cli` — 6 passed.
- `node --test --test-concurrency=1 "tests/**/*.test.ts"` — 58 passed.
- `npm test -w @remiel/mobile` — 16 passed, including CLI byte parity.
- `npm run build -w @remiel/mobile` — exit 0.
- `node --test tests/parity/parity.test.ts` — 2 passed with a local headless adapter using the same KB and competition config as the CLI. The repo's legacy shim passes the assessment case and omits the KB for the ask case.
- SHA-256 of CLI output and calc sidecars matched the baseline for all 42 acceptance fixtures, including T-001 and Q-001.
- `python tools/eval/evaluate.py --split val --skip ask --cli "node apps/cli/src/main.ts" --region-graph data/geo/roads.geojson` — 46 trips, 12 regional and 34 synthetic. Level, factor and mitigation F1 all 1.0000. Segment tolerance 76/76, zero mismatches, reproducible.

## Unfinished actions

None for CORE-FIX. The two unmapped OSM relations have no traversable matching turn in the published graph.

## Next step

Orchestrator can integrate the local `agent/CORE-FIX` branch.

## Blockers

None.

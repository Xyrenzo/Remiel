# S4 RISK

## Current task
Adaptation to CORE's `TripEvaluation` is complete (29.11 18:35). Waiting for CORE to publish `model/build.ts` and the CLI.

## Changed files
- `packages/core/src/{risk,mitigations,counterfactual,i18n,sos}` (new: `risk/{record,policy,unknowns}.ts`,
  `counterfactual/routes.ts`, `mitigations/README.md`; removed: `risk/{competition,fixed}.ts`).
- `data/mitigations.csv` unchanged: 13 measures covering the 12 factors.

## Public API for the CLI / UI
- `risk.assessRecord(evaluation, {catalogue, missingPolicy?, hasSacredRules?, calcRef?}) → AssessRecord`.
- `risk.assessCompetitionRisk(evaluation, catalogue, options)` → S4 fields only (used by the current CLI draft).
- `risk.assess(evaluation, options)` → internal result (truth table, level bounds, missing fields).
- `risk.missingPolicyFromConfig(JSON of config/competition.json)`; default `literal`.
- `mitigations.parseMitigationsCsv(text)`; parameter units are in `mitigations/README.md`.
- `sos.buildSos(SosRequest) → SosResult`.
- `counterfactual.counterfactuals({baseline, evaluateTrip, routes, riskOptions})`;
  `evaluateTrip = change => model.buildEvaluation({...parsed, trip: counterfactual.applyChange(parsed.trip, change)},
  graph, change.route?.router ? {router: change.route.router} : {})`;
  `counterfactual.routeAlternatives(graph, baseline)` (GRAPH `safest` + k-shortest behind CORE's `RouterPort`).

## Decisions
- F-01: an absent collection means none (the verbatim T-001 is red); an explicit null/invalid value arrives as an issue.
- ADR-005 literal: any missing mandatory value → `insufficient_data`, proven factors stay listed. If no trip field
  is missing but an UNKNOWN rule changes the level (e.g. no coordinates), `missing_fields` names the paths behind it.
- Competition `mitigations[]` is `{code}` (plus `segment` only when one code applies at several places).
- Factor locations as S12 asked: sacred = node, cliff_camp = parking ID, permit = zone ID, long_drive = `day-<n>`.
- What-if: every candidate is rebuilt and goes through full `assess`; only a lower level is offered; new factors
  are reported in `introduced`. A departure shift can be large (it may move the start to the previous day).

## Test results
- 29.11 18:30 `npm run typecheck -w @remiel/core` → 0 errors.
- 29.11 18:30 `npm test -w @remiel/core` → 50 tests, 50 pass (AT-01…AT-10, AT-13…AT-18 on model fixtures,
  AT-14 through CORE's parser, boundary and property tests). AT-11/12 are `ask` (assistant stream).
- 29.11 18:29 temporary integration run (scratch tree, deleted afterwards): this branch + CORE's **uncommitted**
  `parse/`, `model/build.ts`, `model/graph-router.ts`, `calc/`, `config/` from
  `t3-8af030f9…` → `tests/acceptance/fixtures` with `command: assess`, checked by `tests/lib/match.ts`:
  40 pass, 0 fail. Verbatim T-001 golden: all 8 keys equal (segments compared on id, distance_km, drive_min).
  Re-run through the real CLI after CORE publishes.

## Unfinished actions
- Re-verify with the published CLI (`node --test "tests/**/*.test.ts"`).

## Next step
After CORE's merge: run the acceptance and contract suites against the CLI.

## Blockers
None.

## CONTRACT_REQUEST
- S1-CORE: keep your uncommitted `parse/trip.ts` change that reports explicit `null` lists as issues
  (committed master drops them silently, which contradicts ADR-005). Explicit `points: null` still gives no issue.
- S1-CORE (CLI): take the policy from `risk.missingPolicyFromConfig`; pass `hasSacredRules` from the offline KB
  so `sacred_site_rules` cites `kb:place:<id>#rules`; `assessRecord` can replace the local record assembly.

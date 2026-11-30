# S2 GRAPH

## Current task
Directed graph, competition router, extended modes, reachability, benchmarks. Started 29.11 13:43 (Codex), resumed by Claude about 18:22 (UTC+5) on branch `agent/S2-GRAPH-resume`. Contract wiring, BMSSP backend and mode tests are done. Only the regional benchmark is open (input missing).

## Changed files
- `packages/core/src/graph/{index,road}.ts`
- `packages/core/src/routing/{index,search,shortest,reachable,backend,alternatives,connected,modes,road}.ts`
- `packages/core/src/routing/bmssp/{bmssp.mjs,bmssp.d.mts,index.ts}`
- `packages/core/src/routing/{shortest,modes,modes.property,road,bmssp}.test.ts`, `routing/README.md`
- `packages/core/bench/{algorithms.ts,run.ts,README.md}`
- `progress/S2-GRAPH.md`

## Decisions
- ADR-003/004 for competition routing: raw JSON ID kinds decide the order, exact integer nano-km are compared.
- Public API changes in this session are additive: `graphRouter`, `fromRoadGraph`, `routingGeoFromProvenance`, `GEO_CONFIDENCE_SCORE`, `bmsspDistances` (all from `@remiel/core/routing`), `GraphOptions.edgeRank` / `.lengthNkm`, `CoverageLimits.trustInferredCoverage`. One behaviour change: `createShortestPathBackend` with flag `bmssp` and no `bmssp` option now uses the bundled BMSSP (pass `bmssp: null` for "unavailable").
- `fromRoadGraph` takes `road.rank` and `road.lenNkm` from CORE's parser, keeps edge indices equal to `road.edges`, keeps unroutable edges with Infinity length, and maps DEF-07 defaulted flags to `null` (unknown).
- geo.ts confidence labels map to heuristic scores 0.9/0.6/0.3 (Safest only). Malformed provenance reads as unknown.
- Connected: only observed coverage, or an explicit competition `no_coverage: false` without provenance, closes a gap. DATA-GEO's builder marks coverage `inferred` (`tools/data/geo/layers.py`), so on regional data the app needs the opt-in `trustInferredCoverage` and must label such a route as an estimate. Default is unchanged (strict).
- BMSSP is a byte-identical copy of `research/bmssp/bmssp.mjs` (a test compares them). The adapter shadows it with Dijkstra: identical result, or fallback plus log. `lexShortest`, `nearestOf`, `graphRouter` take no backend.
- Search zone accepts a node ID or a fraction on a directed edge; partial edge intervals are returned in stable ID order.
- Safest weights edge evidence by confidence. Comfort and FuelEfficient are surface-based proxies.

## Test results
(29.11 about 18:30, `node --version` → v24.16.0, after `npm ci --ignore-scripts`)
- `node --test "packages/core/src/{graph,routing}/**/*.test.ts"` → 30 pass, 0 fail:
  - R3 + exhaustive oracle, 15,000 graphs, 0 mismatches; natural-order mutation rejected on case 491; Yen 1,200 graphs.
  - GeoJSON → CORE parser → CSR vs R3, 6,000 graphs, 0 mismatches; rank mutation rejected; vs CORE fallback router 2,000 graphs; all node pairs of `data/trips_graphs/synthetic.geojson`.
  - BMSSP vs Dijkstra, 5,000 random graphs (full and bounded, both directions, inclusive limit) + 10,000-node grid across modes, Yen, reachability.
  - Mode oracles: shortest/fastest/safest/comfort/fuel-efficient best + Yen k=4 (1,500 graphs each), Connected walk search (3,000), reachable (2,000).
- `npx tsc -p packages/core/tsconfig.json` → no errors in graph/routing; remaining errors are in `counterfactual`, `mitigations`, `risk`, `sos` (RISK, in progress).
- `npm run typecheck -w @remiel/psp-server` → 0 errors; `npm test -w @remiel/psp-server` → 3 pass.
- `node packages/core/bench/run.ts --seed 20261129 --side 64|224 --samples 120 --warmup 20 --budget 60` → all distance checks pass, BMSSP equal on 20/20 full runs per size. Numbers in `bench/README.md`.
- After `git merge master` (`3427f1a`, merge commit `278f185`), 18:32: `npm test -w @remiel/core` → 67 pass, 0 fail; `tsc -p packages/core/tsconfig.json` → 0 errors (supersedes the RISK errors above); PSP tests 3 pass.
- `--graph data/trips_graphs/synthetic.geojson` smoke through the parser path → runs (397 nodes, 331 edges).

## Unfinished actions
- Regional benchmark.

## Next step
- When `C:\Users\kwezz\.t3\projects\remiel\.cache\build\geo\roads.geojson` exists, run the command in `packages/core/bench/README.md` ("Региональный граф") and record the numbers and SHA-256 there.

## Blockers
- Regional graph absent at 18:30: `.cache/build/geo/` holds only PMTiles, `region.geojson`, logs and a staging directory (DATA-GEO's output). Alternative used: synthetic grids, stated as such. Proposal: orchestrator asks DATA-GEO to publish `roads.geojson`, then anyone runs the one command above.

## CONTRACT_REQUEST
- CORE (replaces the earlier `raw_id` request, which `road.rank`/`numericIds`/`defaulted_flags` already satisfy): select `graphRouter` from `@remiel/core/routing` as the `RouterPort` in `apps/cli` wiring. It returns the same results as `fallbackRouter` in the differential tests.
- RISK: `counterfactual/routes.ts` builds its own CSR with `buildGraph`. ID order is preserved, but DEF-07 defaulted flags arrive as confirmed `false` and geo.ts provenance is dropped, which lowers Safest's unknown penalty. Proposal: use `fromRoadGraph(graph)` (edge indices equal `graph.edges`, so `toRoad` is unnecessary).
- UI: for Connected on DATA-GEO data pass `trustInferredCoverage: true` only with a visible "estimate" label.

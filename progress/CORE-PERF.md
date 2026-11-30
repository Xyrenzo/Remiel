# CORE-PERF

## Current task

Reduce cold `safetrip assess` latency on the regional graph and arbitrary GeoJSON graphs. Preserve assessment and calc JSONL bytes. Branch `agent/CORE-PERF` started at `d4f0878`, which differs from the requested baseline `53eaa81` only in the orchestrator progress log.

## Changed files

- `apps/cli/src/{assess,commands,main}.ts`
- `packages/core/src/graph/{index,road}.ts`
- `packages/core/src/num/index.ts`
- `packages/core/src/parse/{graph,parse.test}.ts`
- `packages/core/src/routing/{road,search,shortest}.ts`

## Decisions

- Build one ranked CSR per parsed road graph on first use. Competition shortest paths use the parsed edge IDs and CSR directly. Extended routing adds the flags, geometry, evidence and coordinate views it needs to the same topology.
- Reuse alias resolution across consecutive GeoJSON properties with identical key sequences. Keep exact-key precedence, normalized aliases, warning order, numeric edge-ID ranks and Unicode code-point ordering.
- Defer the parser's string-keyed adjacency maps and fingerprint until callers request them. Reuse the exact decimal parser near rounding boundaries and use integer arithmetic for common lengths.
- Load ask's retrieval dependency graph when ask runs. The CLI uses core subpath imports for assessment startup.

## Test results

- Materialized `data/geo/roads.geojson` with `node tools/data/geo/materialize.ts`. The 66,497,914-byte graph matches SHA-256 `d3c934d8cf06a6750b8a734c23c31c21b16e0a786ce777043f6faa8dd7318509`.
- `node --test --test-concurrency=1 "tests/**/*.test.ts"` passed 58 with 3 existing ask wording TODOs and zero failures. Includes all 42 acceptance fixtures.
- `npm test -w @remiel/core` passed 98. `npm test -w @remiel/cli` passed 6. `npm test -w @remiel/mobile` passed 16, including bundled core and CLI byte parity. `npm run typecheck` passed.
- `python tools/eval/evaluate.py --split val --skip ask --cli "node apps/cli/src/main.ts" --region-graph data/geo/roads.geojson` returned level, factor and mitigation F1 of 1.0000, 76/76 segments in tolerance, zero mismatches and reproducible output and sidecars on both graphs.
- Compared raw `assess` output and `.calc.jsonl` sidecars on 12 regional trips and 34 synthetic trips against `53eaa81`. Every file was byte-identical on Windows and in Docker. The one-trip default graph run also matched explicit `--graph` bytes.
- Differential numeric check against `53eaa81` matched 100,000 cases each for `nano`, `parseNano` and `nanoToDecimalString`. No imports from `ai`, `ai-runtime`, `predict` or `vehicle` in core.
- The first core run caught an explicit rank override being bypassed. The corrected shared CSR builds adjacency from the declared rank, and all requested suites were rerun.

### Cold process wall time

Median of five interleaved baseline and candidate launches for each row, using the first regional validation trip and the 12-trip regional batch. Windows uses Node 24.16.0 and baseline `53eaa81`. Docker uses existing `remiel-lexical` (image `8d9be799e52a`, app inputs identical to `53eaa81`) with candidate source copied into its stopped container. Timing includes Docker start under `--network none --cpus 4 --memory 8g`. The load test runs three busy workers inside that CPU quota.

| Environment | Trips | Before | After | Slowest after |
|---|---:|---:|---:|---:|
| Windows shared host | 1 | 1.945 s | 1.251 s | 1.308 s |
| Windows shared host | 12 | 1.771 s | 1.124 s | 1.247 s |
| Docker | 1 | 2.163 s | 1.444 s | 1.668 s |
| Docker | 12 | 2.569 s | 1.498 s | 1.647 s |
| Docker with three busy workers | 1 | 2.572 s | 1.569 s | 1.630 s |

The 5 s per-trip limit cleared every measured candidate run. The shared host benchmark did not establish the 0.8 s idle target. Windows reported 64% load before the matched benchmark sequence and 42% after it.

### Single-trip V8 CPU profile

Profiles are from separate `node --cpu-prof` launches. File attribution includes child calls where noted, so the rows overlap. Raw profiles and verification scripts are under ignored `.cache/core-perf`.

| Profile item | Windows before → after | Docker before → after |
|---|---:|---:|
| Profile elapsed time | 1835 → 1093 ms | 1883 → 1635 ms |
| `parse/graph.ts` inclusive | 705 → 294 ms | 801 → 614 ms |
| `graph/road.ts` inclusive | 240 → 55 ms | 226 → 92 ms |
| Garbage collection | 227 → 104 ms | 239 → 157 ms |

On Windows, `loadGraph` still accounts for 214 ms of self time after the change, primarily JSON decoding. File reads and Node TypeScript module startup also remain significant.

## Unfinished actions

The 0.8 s idle target is unverified. The release image still needs its post-integration smoke run.

## Next step

The orchestrator can integrate `agent/CORE-PERF` locally. REL can rerun the one-trip smoke test on the rebuilt image.

## Blockers

None for integration. A controlled idle host was unavailable for the latency measurement.

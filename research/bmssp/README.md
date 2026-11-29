# BMSSP (Duan–Mao–Mao–Shu–Yin 2025) vs Dijkstra — reproducible study

This folder holds an implementation of BMSSP from arXiv:2504.17033 v2, differential tests and benchmarks against binary-heap Dijkstra. The analysis and result tables (Russian) are in [`docs/research/R7_bmssp.md`](../../docs/research/R7_bmssp.md). Research code only; nothing here is used by the product.

## Files

| File | Purpose |
|---|---|
| `bmssp.mjs` | BMSSP v2. `sssp(g, src)`, `ssspBounded(g, src, B)`, `makeBmssp(g, opts)`, `makeBmsspCD(cd, n)` (runs on the constant-degree graph and maps distances back) |
| `bmssp_v1.mjs` | v1: same algorithm with labels `(dist, hop, v, Pred)` in 4 separate arrays. Used for the memory-layout ablation |
| `graph.mjs` | CSR builder (R3 layout `fOff/fAdj/to/w`), seeded generators, `constantDegree`, `distHash` |
| `dijkstra.mjs` | Baselines. Binary-heap Dijkstra (heap copied from R3 `lexsp.mjs`), radix-heap Dijkstra, output-sensitive bounded Dijkstra |
| `difftest.mjs` | Differential tests against the R3 oracle and the baseline, plus fault injection via `MUTATE=…` |
| `bench.mjs` / `bench_child.mjs` | Benchmark driver. Each (graph, algorithm) runs in its own child process so peak RSS is measured per configuration |
| `reach.mjs` | Reachability (search-zone) comparison for 15/30/60/120-minute budgets |
| `paired.mjs` | Paired in-process timing: algorithms alternate per source in one process (robustness check against load drift between child processes) |
| `summarize.mjs` | Builds `results/summary.md` (the tables used in R7) from the CSV files |
| `notes_sources.md` | Condensed notes on the paper and the implementation survey |
| `PROGRESS.md` | Work log |
| `results/` | All outputs (JSON + CSV + logs). `results/v1/` holds the v1 difftest outputs |

Requirements: Node ≥ 22 (measured on v24.16.0). No npm dependencies. The code imports `../r3-routing/lexsp.mjs`, which serves as the oracle and the source of the R3 `timeBoundedReach`.

## Reproduction (from this folder)

```bash
# 1. correctness: 3 seeds x (6000 small + 600 medium graphs), ~1.5 min per seed
for s in 1 2 3; do node difftest.mjs $s 6000 600; done          # -> results/difftest_seed<s>.json
# fault injection: every mutant must produce mismatches
for M in pullBoundMax noPrependS noK noW baseK; do MUTATE=$M node difftest.mjs 1 1000 100; done

# 2. main benchmark (~1.5 h on the reference machine): SSSP and bounded (q50, q10), 6 families x 4 sizes
node bench.mjs --tag=main                                         # -> results/bench_main.{json,csv}, log on stdout
#    supplementary runs used in R7:
node bench.mjs --tag=ablation --sizes=1e5 --algos=dijkstra,bmssp,bmssp-noprune,bmssp-v1 --modes=full
node bench.mjs --tag=radix --algos=dijkstra,dijkstra-radix --modes=full,q50,q10

#    n = 1e6 re-run used in R7 (the 1e6 part of `main` was interrupted, see below):
node bench.mjs --tag=main1e6 --sizes=1e6 --cdCap=6e6

# 3. reachability on the road-like grid with time weights
node reach.mjs --sizes=224,316,1000 --sources=20                  # -> results/reach.{json,csv}

# 4. paired in-process timing (same 5 sources as the bench; needs results/bench_<tag>.json)
for f in grid r2 r4 r8 r16 sf; do node paired.mjs $f 100000 main; done
for f in grid r2 r4 r8 r16 sf; do node --max-old-space-size=8192 paired.mjs $f 1000000 main1e6; done   # -> results/paired.jsonl

# 5. tables
node summarize.mjs main,main1e6                                   # -> results/summary.md
```

**Incident (reference run).** During the night of 28→29 Nov the machine apparently went to sleep. `bmssp-cd` for r2 at n = 10⁶ hit the 45-minute child timeout, and the T3 server restart then killed the driver. All rows up to that point are valid and kept in `bench_main.*`. On the next day a single run of that configuration took 14.7 s. Every n = 10⁶ configuration was re-measured under the tag `main1e6`; `summarize.mjs` prefers those rows.

Quick smoke run (< 1 min): `node difftest.mjs 1 300 30 && node bench.mjs --tag=smoke --sizes=1e3 --families=grid,r4`.

## Configuration and seeds

| Item | Value |
|---|---|
| Road-like grid `grid` | `roadGrid(S, seed=7)`, S = round(√n). This is the exact R3 `bench.mjs` generator with the same PRNG (mulberry32) and the same call order: 1.5 km spacing with 30 % jitter, each grid edge kept with p = 0.61, 4 % one-way, length = euclid·(1+U·0.3) rounded to metres. Length weights in integer nano-km. Time weights `len_nkm·{2,3,4,8}` are half-nano-minutes for 60/40/30/15 km/h |
| Random sparse `r2/r4/r8/r16` | `randomSparse(n, deg, seed = 42+deg)`: m = n·deg arcs with uniform endpoints (no self-loops) and integer weights U[1, 10⁶] |
| Scale-free `sf` | `scaleFree(n, m0=2, seed=43)`: undirected Barabási–Albert, each link stored as 2 arcs with independent U[1, 10⁶] weights |
| Sizes | n ∈ {10³, 10⁴, 10⁵, 10⁶} (the grid uses S² ≈ n: 1 024, 10 000, 99 856, 10⁶) |
| Sources | 5 per graph, from `rng(99)`; a vertex is accepted only if its full SSSP reaches ≥ 10 % of the vertices. Runs cycle through the sources in the same order for every algorithm |
| Bounded modes | `q50` / `q10`: B = (50 % / 10 % quantile of the finite distances from that source) + 1, computed by Dijkstra in the `prep` child. The same B goes to every algorithm |
| Runs | n ≤ 10⁴: 10 warm-up + 15 timed; 10⁵: 3 + 7; 10⁶: 1 + 5. Each timed run is one query |
| BMSSP parameters | k = ⌊log₂^{1/3} n⌋, t = ⌊log₂^{2/3} n⌋, L = ⌈log₂ n / t⌉ (`params(n)`); `pruneComplete = true` |
| Constant-degree variant | `bmssp-cd` runs only when n′ = 2m ≤ `--cdCap` (default 5·10⁶). Above that the configuration is recorded as skipped |
| Reachability | 20 sources (`rng(2026)`, giant component, full reach ≥ 50 %), budgets T ∈ {15, 30, 60, 120} min, B = T·2·10⁹ + 1, i.e. d ≤ T |

## Methodology

- **Same input for every algorithm.** All algorithms read the same CSR and the same integer weights. Correctness is checked by exact equality (`distHash` of the whole distance array, compared with Dijkstra for every source and mode).
- **Timing.** `performance.now()` around a single query on a pre-allocated context. Each query re-initialises its O(n) arrays; this cost is included for both algorithms. No forced GC between runs, so allocation and GC cost count against the algorithm that causes it. Results report the median and IQR (q1–q3, linear interpolation) of the per-run times.
- **Preprocessing.** The constant-degree transform (`preMs`) and context allocation (`allocMs`) are reported separately and excluded from query times.
- **Edge relaxations.** Counted as edge scans: every `(u,v)` for which `d̂[u]+w` is computed and compared. For BMSSP this sums FindPivots, BaseCase and the BMSSP relaxation step.
- **Memory.** `process.resourceUsage().maxRSS` (on Windows, the peak working set) of the child process at its end. `rssDeltaMB = maxRSS − RSS right after the graph was built`, which isolates the algorithm and its context from the graph itself.
- **Noise.** The reference runs shared the machine with other agents: i5-12450H, 12 logical CPUs, 16 GB RAM, Windows 11, Node v24.16.0. Absolute times are therefore biased upward and the IQR is wider than on a quiet machine. Ratios are more stable because each algorithm sees the same load over minutes, though not exactly the same load. To re-measure on a quiet machine, run the same commands; `results/bench_<tag>.json` records the CPU, OS, Node version and start/finish timestamps.

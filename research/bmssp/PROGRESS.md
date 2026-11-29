# BMSSP-R progress log

Agent: BMSSP-R (algorithmic research). Scope: `research/bmssp/`, `docs/research/R7_bmssp.md`. No commits.
Times are local (UTC+5), taken from `date`.

## Milestones
- [x] M0 2026-11-28 22:05 — start (fresh; previous attempt produced nothing)
- [x] M1 22:12 paper spec (arXiv:2504.17033 v2) + implementation survey -> `notes_sources.md`
- [x] M2 22:15 implementation v1 (`bmssp_v1.mjs`, 4-tuple labels), constant-degree transform, baseline Dijkstra
- [x] M3 22:18 v1 differential tests green (3 seeds, 0 mismatches) + 5/5 fault-injection mutants caught -> `results/v1/`
- [x] M2b 22:20 v2 (`bmssp.mjs`, packed (dist, hop*2^32+Pred+1) labels, ~1.1-1.3x faster than v1)
- [x] M3b 22:25 v2 differential tests green: seeds 1-3, 126k small-graph runs + 9k medium-graph runs, 0 mismatches  <-- CHECKPOINT 1
- [x] M4 benchmarks -> `results/bench_main.*` (n<=1e5 + part of 1e6), `results/bench_main1e6.*` (all 1e6), ablation, radix, paired
- [x] M5 reachability -> `results/reach.*` (0 mismatches)
- [x] M6 README.md + docs/research/R7_bmssp.md final (2026-11-29 ~14:05)

## Log
- 22:05 created PROGRESS.md; launched paper/survey fetches
- 22:12 notes_sources.md written
- 22:18 v1 green; profile: 77% of time in the two relaxation loops (bmssp 45%, findPivots 32%)
- 22:20 v2 packed labels; quick difftest + mutants green
- 22:22 R7 skeleton with §1-3 written; reach.mjs written and smoke-tested (0 mismatches)
- 22:25 v2 full difftest green; main bench started after mutants
- 22:27 CHECKPOINT 1 written to R7 (status + §4 correctness). added CD degree check to difftest (smoke 0 violations)
- 22:29 README written; radix-heap Dijkstra added (smoke difftest 0 mismatches)
- 22:30 main bench at n=1e5/1e6; queued chain: ablation -> radix -> reach -> final difftest (bkc3how2a). R7 §8 limitations written; summarize.mjs builds tables
- 13:26 T3 server restart killed background jobs (~23:17; machine likely slept: r2-1e6 bmssp-cd hit 45-min timeout, single run measured now = 14.7 s). Resuming: main1e6 + chain
- 13:47 main1e6, ablation, radix, reach, final difftest (0 mism, cdCheck 0 viol, radix 0 mism) done; paired in-process run started
- 13:50 R7 §5 tables (generated), §6 reach, §7 interpretation, final status written; claims re-checked against CSV; README updated (paired, incident). waiting for paired 1e6
- 14:00 paired run done (BMSSP 2.8-5.7x, CD 20-67x, all correct); R7 §5.6 filled; FINAL deliverables complete

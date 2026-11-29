# Source notes (condensed; full write-up goes to docs/research/R7_bmssp.md)

## Paper: arXiv:2504.17033 v2 (30 Jul 2025), Duan, Mao, Mao, Shu, Yin — read via arxiv.org/html
- Constant-degree: v -> zero-weight cycle of x_vw (one per in/out neighbour w); (u,v) -> x_uv -> x_vu, w_uv. in/out deg <= 2, n',m' = O(m) (exact sizes not stated).
- Assumption 2.1 distinct path lengths: tuple <l, alpha, v_alpha, ..., v_1>; O(1) compare with Pred and alpha:
  relax tie in (l, alpha): compare u vs Pred[v] (u == Pred[v] -> treat as <=/update); compare d[u] vs d[v], u!=v tie: compare endpoints.
- Remark 3.4: relaxations use <= ("so that an edge relaxed on a lower level can be re-used on upper levels").
- Lemma 3.3 D: D0 (batch prepends) + D1 (inserts), blocks <= M, BST (red-black) over D1 upper bounds; Init: D1 = one empty block ub=B.
  Insert: replace only if smaller; binary search first block with ub >= b; split > M by median (O(M)).
  BatchPrepend: L<=M one block at front of D0; else O(L/M) blocks of <= ceil(M/2) via repeated medians.
  Pull: prefix of D0 blocks and of D1 blocks, each side until >= M or exhausted. If union <= M: return all, x=B.
  Else M smallest, delete them, x = smallest remaining value. Delete: O(1); empty D1 block -> remove bound from BST.
- Alg1 FindPivots, Alg2 BaseCase, Alg3 BMSSP as in R7 §1. M = 2^{(l-1)t}; P empty -> B'_0 = B; loop `while |U| < k2^{lt} and D non-empty`.
  Prose/Lemma 3.9: D empty -> successful, B' = B; else partial B' = B'_i.
- k = floor(log^{1/3} n), t = floor(log^{2/3} n), top call l = ceil(log n / t), B = inf, S = {s}. Log base not stated (base 2 needed for k2^{lt} >= n).
- Lemma 3.10: before iteration i, min_{x in D} d(x) >= B'_{i-1}; Remark 3.8: U_i disjoint. NOTE: a vertex left in D with a stale value can be
  completed by a child call -> violates 3.10/3.8 as literally written (logtwothirds AUDIT F3 also adds a settled-vertex filter).

## Implementations (GitHub, checked 2026-11-28 via api.github.com)
- primaryaesthetics/logtwothirds: Rust+PyO3, MIT. Most faithful (self-audit vs Alg 1-3 + Lemma 3.3; deviations: sorted list+bisect for bounds,
  1 cycle vertex per edge end, lazy heap in BaseCase, settled filter). Bench (median of 5): random m=4n n=1e6 854 ms Dijkstra vs 24.6 s (29x);
  1e7 26x; BA 1e6 34x; USA-road-NY 64x slower. "bmssp-fast" simplified 1.12-1.24x slower. No memory numbers.
- alphastrata/DunMaoSSSP: Rust, MIT. Simplified: no Lemma 3.3 BST, BaseCase cap max(k+|S|,1000), Dijkstra fallback for n<50k or m<200k,
  goal-directed early exit; claims 15x vs petgraph on LiveJournal (one run).
- danalec/DMMSY-SSSP: C99, Apache-2.0 OR MIT. Not BMSSP (issue #3 "This is not an implementation of BMSSP"); "20,000x" claim tied to -ffast-math
  optimising away a check (issue #2: 0.9-1.1x without it).
- Castro et al. arXiv:2511.03007 (C++): Dijkstra 3-4x faster all scenarios up to 1e7 vertices; crossover estimate > 1e67 vertices.
- Valko et al. arXiv:2509.13448 (Rust, Lightning Network): BMSSP consistently slower.
- Others: DiogoRibeiro7/bmssp (Py, MIT), bzantium/bmssp-python (MIT), lcs147/bmssp (C++ header-only, MIT), Suigin-PolarisAi/BMSSP (no license).
Decision: implement from the paper (no code copied); logtwothirds is MIT and was used only as a cross-reference for design questions (not read in code form).

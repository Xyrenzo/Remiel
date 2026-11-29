// BMSSP — Duan, Mao, Mao, Shu, Yin, "Breaking the Sorting Barrier for Directed Single-Source Shortest Paths",
// arXiv:2504.17033 v2 (2025). Implemented from the paper (Algorithms 1-3, Lemma 3.3); no third-party code copied.
// Research code for an objective comparison against binary-heap Dijkstra — NOT a production router.
//
// Graph: CSR of research/r3-routing/lexsp.mjs ({ n, fOff, fAdj, to, w }), non-negative integer weights in Float64Array.
// API:   sssp(g, src) -> Float64Array dist;  ssspBounded(g, src, B) -> exact dist for d < B, Infinity otherwise.
//        makeBmssp(g, opts) -> reusable context { sssp, ssspBounded, stats, params, pred }.
//
// Assumption 2.1 (all path lengths distinct) is emulated as the paper prescribes (Sec. 2): a path is compared by
// <length, hops, ...vertices...> with O(1) comparisons using the stored hop count and Pred. v2 packs (hop, Pred) into one
// exact double  k2 = hop * 2^32 + (Pred + 1)  interleaved with the length: lab[2v] = dist, lab[2v+1] = k2.
// The resulting strict total order on labels is (length, hops, Pred, v) — a valid tie-break: extending a path by an edge
// strictly increases (length, hops), and two labels of the same vertex are ordered by Pred as in the paper.
// Exactness requires hop < 2^21 (checked after every run). v1 (bmssp_v1.mjs) keeps four separate arrays, same logic.

const KS = 4294967296; // 2^32
const KMAX = 2097151 * KS; // hop limit for exact packing
function lt(d1, k1, v1, d2, k2, v2) { return d1 < d2 || (d1 === d2 && (k1 < k2 || (k1 === k2 && v1 < v2))); }
const T = (d, k, v) => ({ d, k, v });
const TINF = T(Infinity, 0, 0);
const ltT = (a, b) => lt(a.d, a.k, a.v, b.d, b.k, b.v);

// In-place quickselect on 3 parallel arrays over [lo, hi): index kth gets the element of rank kth,
// [lo, kth) smaller, (kth, hi) larger (keys are distinct).
function select(vs, ds, ks, lo, hi, kth) {
  hi--;
  while (hi > lo) {
    const mid = (lo + hi) >> 1;
    if (lt(ds[mid], ks[mid], vs[mid], ds[lo], ks[lo], vs[lo])) swap(vs, ds, ks, mid, lo);
    if (lt(ds[hi], ks[hi], vs[hi], ds[lo], ks[lo], vs[lo])) swap(vs, ds, ks, hi, lo);
    if (lt(ds[hi], ks[hi], vs[hi], ds[mid], ks[mid], vs[mid])) swap(vs, ds, ks, hi, mid);
    const pd = ds[mid], pk = ks[mid], pv = vs[mid];
    let i = lo, j = hi;
    while (i <= j) {
      while (lt(ds[i], ks[i], vs[i], pd, pk, pv)) i++;
      while (lt(pd, pk, pv, ds[j], ks[j], vs[j])) j--;
      if (i <= j) { swap(vs, ds, ks, i, j); i++; j--; }
    }
    if (kth <= j) hi = j; else if (kth >= i) lo = i; else return;
  }
}
function swap(vs, ds, ks, a, b) { let t = vs[a]; vs[a] = vs[b]; vs[b] = t; t = ds[a]; ds[a] = ds[b]; ds[b] = t; t = ks[a]; ks[a] = ks[b]; ks[b] = t; }

class Block { constructor(id) { this.id = id; this.vs = []; this.ds = []; this.ks = []; this.ud = 0; this.uk = 0; this.uv = 0; } }

// Lemma 3.3 block-based linked-list structure D (one instance per recursion level; keys = vertices).
// D0: batch-prepended blocks (array; FRONT of the sequence = END of the array). D1: inserted blocks sorted by upper bound;
// the "BST over upper bounds" is a sorted array + binary search (O(log) search, O(#blocks) memmove per split).
// Delete is O(1) (swap-with-last inside a block); empty blocks are dropped lazily when they reach the front.
class BlockDS {
  constructor(n) { this.st = new Int32Array(n); this.bid = new Int32Array(n); this.pos = new Int32Array(n); this.ep = 0; this.size = 0; this.blocks = []; this.d0 = []; this.d1 = []; this.M = 1; this.B = TINF; this.sv = []; this.sd = []; this.sk = []; this.x = TINF; this.stats = null; }
  newBlock() { const b = new Block(this.blocks.length); this.blocks.push(b); return b; }
  init(M, B, ep) { this.M = M; this.B = B; this.ep = ep; this.size = 0; this.blocks = []; this.d0 = []; const b = this.newBlock(); b.ud = B.d; b.uk = B.k; b.uv = B.v; this.d1 = [b]; }
  remove(v) {
    const b = this.blocks[this.bid[v]], i = this.pos[v], last = b.vs.length - 1;
    if (i !== last) { const y = b.vs[last]; b.vs[i] = y; b.ds[i] = b.ds[last]; b.ks[i] = b.ks[last]; this.pos[y] = i; }
    b.vs.pop(); b.ds.pop(); b.ks.pop(); this.st[v] = 0; this.size--;
  }
  append(b, v, d, k) { this.pos[v] = b.vs.length; b.vs.push(v); b.ds.push(d); b.ks.push(k); this.st[v] = this.ep; this.bid[v] = b.id; this.size++; }
  insert(v, d, k) {
    if (this.st[v] === this.ep) { const b = this.blocks[this.bid[v]], i = this.pos[v]; if (!(d < b.ds[i] || (d === b.ds[i] && k < b.ks[i]))) return; this.remove(v); }
    const d1 = this.d1; let lo = 0, hi = d1.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1, bb = d1[mid]; if (lt(bb.ud, bb.uk, bb.uv, d, k, v)) lo = mid + 1; else hi = mid; }
    const b = d1[lo]; this.append(b, v, d, k);
    if (b.vs.length > this.M) this.split(lo);
  }
  split(idx) {
    const b = this.d1[idx], cnt = b.vs.length, low = cnt >> 1; // first block: elements below the median
    select(b.vs, b.ds, b.ks, 0, cnt, low - 1);
    const nb = this.newBlock();
    nb.vs = b.vs.slice(0, low); nb.ds = b.ds.slice(0, low); nb.ks = b.ks.slice(0, low);
    nb.ud = nb.ds[low - 1]; nb.uk = nb.ks[low - 1]; nb.uv = nb.vs[low - 1];
    b.vs = b.vs.slice(low); b.ds = b.ds.slice(low); b.ks = b.ks.slice(low);
    for (let i = 0; i < nb.vs.length; i++) { this.bid[nb.vs[i]] = nb.id; this.pos[nb.vs[i]] = i; }
    for (let i = 0; i < b.vs.length; i++) this.pos[b.vs[i]] = i;
    this.d1.splice(idx, 0, nb);
    if (this.stats) this.stats.splits++;
  }
  // L given as 3 scratch arrays (deduplicated by the caller); every value is smaller than all values in D.
  batchPrepend(Lv, Ld, Lk, len) {
    for (let j = 0; j < len; j++) if (this.st[Lv[j]] === this.ep) this.remove(Lv[j]);
    if (len === 0) return;
    const M = this.M;
    if (len <= M) { const b = this.newBlock(); for (let j = 0; j < len; j++) this.append(b, Lv[j], Ld[j], Lk[j]); this.d0.push(b); return; }
    const cap = Math.ceil(M / 2), ranges = []; if (this.stats) this.stats.bpMulti++;
    const part = (lo, hi) => { if (hi - lo <= cap) { ranges.push(lo, hi); return; } const mid = (lo + hi) >> 1; select(Lv, Ld, Lk, lo, hi, mid); part(lo, mid); part(mid, hi); };
    part(0, len);
    for (let r = ranges.length - 2; r >= 0; r -= 2) { const b = this.newBlock(); for (let j = ranges[r]; j < ranges[r + 1]; j++) this.append(b, Lv[j], Ld[j], Lk[j]); this.d0.push(b); }
  }
  // Returns S' (|S'| <= M, the smallest values) and sets this.x: B if D is now empty, else min(D) (> max S').
  pull() {
    const M = this.M, d0 = this.d0, d1 = this.d1;
    let c0 = 0, j0 = d0.length - 1; while (j0 >= 0 && c0 < M) { c0 += d0[j0].vs.length; j0--; }
    let c1 = 0, j1 = 0; while (j1 < d1.length && c1 < M) { c1 += d1[j1].vs.length; j1++; }
    const total = c0 + c1; let S;
    if (total <= M) {
      S = new Array(total); let q = 0;
      for (let j = d0.length - 1; j > j0; j--) for (const v of d0[j].vs) { S[q++] = v; this.st[v] = 0; }
      for (let j = 0; j < j1; j++) for (const v of d1[j].vs) { S[q++] = v; this.st[v] = 0; }
      this.size -= total; d0.length = j0 + 1;
      if (j1 >= d1.length) { const last = d1[d1.length - 1]; last.vs = []; last.ds = []; last.ks = []; this.d1 = [last]; } else d1.splice(0, j1);
    } else {
      const sv = this.sv, sd = this.sd, sk = this.sk; sv.length = sd.length = sk.length = 0;
      const gather = (b) => { for (let i = 0; i < b.vs.length; i++) { sv.push(b.vs[i]); sd.push(b.ds[i]); sk.push(b.ks[i]); } };
      for (let j = d0.length - 1; j > j0; j--) gather(d0[j]);
      for (let j = 0; j < j1; j++) gather(d1[j]);
      select(sv, sd, sk, 0, total, M - 1); if (this.stats) this.stats.pullSelect++;
      S = sv.slice(0, M); for (const v of S) this.remove(v);
      while (d0.length && d0[d0.length - 1].vs.length === 0) d0.pop();
      while (d1.length > 1 && d1[0].vs.length === 0) d1.shift();
    }
    if (this.size === 0) this.x = this.B;
    else {
      let bd = Infinity, bk = 0, bv = 0;
      const scan = (b) => { for (let i = 0; i < b.vs.length; i++) if (lt(b.ds[i], b.ks[i], b.vs[i], bd, bk, bv)) { bd = b.ds[i]; bk = b.ks[i]; bv = b.vs[i]; } };
      for (let j = this.d0.length - 1; j >= 0; j--) if (this.d0[j].vs.length) { scan(this.d0[j]); break; }
      for (let j = 0; j < this.d1.length; j++) if (this.d1[j].vs.length) { scan(this.d1[j]); break; }
      this.x = T(bd, bk, bv);
    }
    if (this.stats) { this.stats.pulls++; this.stats.pulled += S.length; }
    return S;
  }
}

// Binary heap with lazy deletion for BaseCase, keyed by (d, k2, v).
class TupleHeap {
  constructor(cap = 64) { this.d = new Float64Array(cap); this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.size = 0; }
  grow() { const c = this.d.length * 2; const d = new Float64Array(c), k = new Float64Array(c), v = new Int32Array(c); d.set(this.d); k.set(this.k); v.set(this.v); this.d = d; this.k = k; this.v = v; }
  push(d, k, v) {
    if (this.size === this.d.length) this.grow();
    const D = this.d, K = this.k, V = this.v; let i = this.size++;
    while (i > 0) { const q = (i - 1) >> 1; if (!lt(d, k, v, D[q], K[q], V[q])) break; D[i] = D[q]; K[i] = K[q]; V[i] = V[q]; i = q; }
    D[i] = d; K[i] = k; V[i] = v;
  }
  pop() {
    const D = this.d, K = this.k, V = this.v; const top = V[0]; const n = --this.size; if (n === 0) return top;
    const d = D[n], k = K[n], v = V[n]; let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && lt(D[c + 1], K[c + 1], V[c + 1], D[c], K[c], V[c])) c++; if (!lt(D[c], K[c], V[c], d, k, v)) break; D[i] = D[c]; K[i] = K[c]; V[i] = V[c]; i = c; }
    D[i] = d; K[i] = k; V[i] = v; return top;
  }
}

export function params(n) {
  const lg = Math.log2(Math.max(2, n)), c = Math.cbrt(lg);
  const k = Math.max(1, Math.floor(c + 1e-9)), t = Math.max(1, Math.floor(c * c + 1e-9));
  return { k, t, L: Math.max(1, Math.ceil(lg / t - 1e-9)) };
}

// opts: { k, t, L } overrides (testing); pruneComplete (default true): after U_i returns, delete U_i from D
// (R7 §1.6: makes Lemma 3.10 / Remark 3.8 hold literally); debug: check invariants; mutate: fault injection for tests.
export function makeBmssp(g, opts = {}) {
  const { n, fOff, fAdj, to, w } = g;
  const P0 = params(n); const k = opts.k ?? P0.k, t = opts.t ?? P0.t, L = opts.L ?? Math.max(1, Math.ceil(Math.log2(Math.max(2, n)) / t - 1e-9));
  const prune = opts.pruneComplete ?? true, debug = !!opts.debug, mut = opts.mutate ?? '';
  const lab = new Float64Array(2 * n), pe = new Int32Array(n), dist = new Float64Array(n);
  const wMark = new Int32Array(n), wiMark = new Int32Array(n), rootSt = new Int32Array(n), rootOf = new Int32Array(n), cnt = new Int32Array(n), bcMark = new Int32Array(n);
  const uMark = [null], kMark = [null], kIdx = [null], DS = [null], Kbuf = [null];
  for (let l = 1; l <= L; l++) { uMark.push(new Int32Array(n)); kMark.push(new Int32Array(n)); kIdx.push(new Int32Array(n)); DS.push(new BlockDS(n)); Kbuf.push({ v: [], d: [], k: [] }); }
  const heap = new TupleHeap(64); const pathBuf = [];
  let stamp = 1;
  const stats = { relax: 0, relaxFP: 0, relaxBC: 0, relaxBM: 0, calls: new Array(L + 1).fill(0), partial: 0, pivots: 0, fpEarly: 0, inserts: 0, prepended: 0, pulls: 0, pulled: 0, splits: 0, pruned: 0, bpMulti: 0, pullSelect: 0 };
  for (let l = 1; l <= L; l++) DS[l].stats = stats;
  const resetStats = () => { for (const key of Object.keys(stats)) if (key === 'calls') stats.calls.fill(0); else stats[key] = 0; };
  const tup = (v) => T(lab[2 * v], lab[2 * v + 1], v);
  const fail = (msg) => { throw new Error('BMSSP invariant: ' + msg); };

  function baseCase(B, S) {
    if (debug && S.length !== 1) fail('base case |S| != 1');
    const x = S[0], sb = ++stamp; let relax = 0;
    heap.size = 0; heap.push(lab[2 * x], lab[2 * x + 1], x);
    const U0 = [x]; bcMark[x] = sb; const done = ++stamp;
    while (heap.size > 0 && U0.length < k + 1) {
      const u = heap.pop();
      if (bcMark[u] === done) continue; // already extracted (lazy deletion)
      if (bcMark[u] !== sb) U0.push(u);
      bcMark[u] = done;
      const du = lab[2 * u], ku = lab[2 * u + 1], nk = ku - (ku % KS) + KS + u + 1;
      for (let i = fOff[u], end = fOff[u + 1]; i < end; i++) {
        const e = fAdj[i], v = to[e], nd = du + w[e]; relax++;
        const dv = lab[2 * v];
        if ((nd < dv || (nd === dv && nk <= lab[2 * v + 1])) && lt(nd, nk, v, B.d, B.k, B.v)) {
          lab[2 * v] = nd; lab[2 * v + 1] = nk; pe[v] = e;
          if (bcMark[v] !== done) heap.push(nd, nk, v);
        }
      }
    }
    stats.relaxBC += relax;
    if (mut === 'baseK' && U0.length > k) U0.length = k;
    if (U0.length <= k) return { Bp: B, U: U0 };
    let mi = 0; for (let i = 1; i < U0.length; i++) { const a = U0[i], b = U0[mi]; if (lt(lab[2 * b], lab[2 * b + 1], b, lab[2 * a], lab[2 * a + 1], a)) mi = i; }
    const Bp = tup(U0[mi]); const U = []; for (let i = 0; i < U0.length; i++) if (i !== mi) U.push(U0[i]);
    stats.partial++;
    return { Bp, U };
  }

  function findPivots(B, S) {
    const sw = ++stamp; const W = S.slice(); for (const x of S) wMark[x] = sw;
    let prev = S, relax = 0; const limit = k * S.length;
    for (let r = 1; r <= k; r++) {
      const si = ++stamp; const Wi = [];
      for (let a = 0; a < prev.length; a++) {
        const u = prev[a], du = lab[2 * u], ku = lab[2 * u + 1], nk = ku - (ku % KS) + KS + u + 1;
        for (let i = fOff[u], end = fOff[u + 1]; i < end; i++) {
          const e = fAdj[i], v = to[e], nd = du + w[e]; relax++;
          const dv = lab[2 * v];
          if (nd < dv || (nd === dv && nk <= lab[2 * v + 1])) {
            lab[2 * v] = nd; lab[2 * v + 1] = nk; pe[v] = e;
            if (lt(nd, nk, v, B.d, B.k, B.v)) {
              if (wiMark[v] !== si) { wiMark[v] = si; Wi.push(v); }
              if (wMark[v] !== sw) { wMark[v] = sw; W.push(v); }
            }
          }
        }
      }
      if (W.length > limit) { stats.relaxFP += relax; stats.fpEarly++; return { P: S, W }; }
      prev = Wi;
    }
    stats.relaxFP += relax;
    // forest F on W: parent(x) = Pred[x] if Pred[x] in W and the edge is tight (same length and hop + 1)
    const sr = ++stamp;
    for (let a = 0; a < W.length; a++) {
      let x = W[a]; if (rootSt[x] === sr) continue;
      pathBuf.length = 0; let r;
      for (;;) {
        if (rootSt[x] === sr) { r = rootOf[x]; break; }
        pathBuf.push(x); const kx = lab[2 * x + 1], p = (kx % KS) - 1;
        if (p >= 0 && wMark[p] === sw && lab[2 * x] === lab[2 * p] + w[pe[x]] && kx - (kx % KS) === lab[2 * p + 1] - (lab[2 * p + 1] % KS) + KS) x = p; else { r = x; break; }
      }
      for (let i = 0; i < pathBuf.length; i++) { rootSt[pathBuf[i]] = sr; rootOf[pathBuf[i]] = r; }
    }
    for (let a = 0; a < W.length; a++) cnt[rootOf[W[a]]] = 0;
    for (let a = 0; a < W.length; a++) cnt[rootOf[W[a]]]++;
    const P = []; for (const x of S) if (rootOf[x] === x && cnt[x] >= k) P.push(x);
    stats.pivots += P.length;
    return { P, W };
  }

  function bmssp(l, B, S, top) {
    stats.calls[l]++;
    if (l === 0) return baseCase(B, S);
    if (debug && S.length > 2 ** (l * t)) fail(`|S|=${S.length} > 2^(lt)`);
    const { P, W } = findPivots(B, S);
    const D = DS[l]; const M = Math.min(2 ** ((l - 1) * t), n + 1);
    D.init(M, B, ++stamp);
    for (const x of P) D.insert(x, lab[2 * x], lab[2 * x + 1]);
    stats.inserts += P.length;
    const um = uMark[l], km = kMark[l], ki = kIdx[l], K = Kbuf[l];
    const su = ++stamp; const U = [];
    const limit = top ? Infinity : k * 2 ** (l * t);
    let lastBp = B, relax = 0, ins = 0;
    while (U.length < limit && D.size > 0) {
      const Si = D.pull(); let Bi = D.x;
      if (mut === 'pullBoundMax' && Si.length) { let mx = Si[0]; for (const x of Si) if (ltT(tup(mx), tup(x))) mx = x; Bi = tup(mx); }
      if (debug) { if (Si.length > M) fail('pull > M'); for (const x of Si) if (!ltT(tup(x), Bi)) fail('pulled value >= x'); }
      const r = bmssp(l - 1, Bi, Si, false); const Bpi = r.Bp, Ui = r.U;
      for (let a = 0; a < Ui.length; a++) { const u = Ui[a]; if (um[u] !== su) { um[u] = su; U.push(u); } if (prune && D.st[u] === D.ep) { D.remove(u); stats.pruned++; } }
      const sk = ++stamp; K.v.length = K.d.length = K.k.length = 0;
      for (let a = 0; a < Ui.length; a++) {
        const u = Ui[a], du = lab[2 * u], ku = lab[2 * u + 1], nk = ku - (ku % KS) + KS + u + 1;
        for (let i = fOff[u], end = fOff[u + 1]; i < end; i++) {
          const e = fAdj[i], v = to[e], nd = du + w[e]; relax++;
          const dv = lab[2 * v];
          if (nd < dv || (nd === dv && nk <= lab[2 * v + 1])) {
            lab[2 * v] = nd; lab[2 * v + 1] = nk; pe[v] = e;
            if (!lt(nd, nk, v, Bi.d, Bi.k, Bi.v)) { if (lt(nd, nk, v, B.d, B.k, B.v)) { D.insert(v, nd, nk); ins++; } }
            else if (!lt(nd, nk, v, Bpi.d, Bpi.k, Bpi.v)) {
              if (km[v] === sk) { const j = ki[v]; if (nd < K.d[j] || (nd === K.d[j] && nk < K.k[j])) { K.d[j] = nd; K.k[j] = nk; } }
              else { km[v] = sk; ki[v] = K.v.length; K.v.push(v); K.d.push(nd); K.k.push(nk); }
            }
          }
        }
      }
      if (mut !== 'noPrependS') for (const x of Si) {
        const dx = lab[2 * x], kx = lab[2 * x + 1];
        if (!lt(dx, kx, x, Bpi.d, Bpi.k, Bpi.v) && lt(dx, kx, x, Bi.d, Bi.k, Bi.v)) {
          if (km[x] === sk) { const j = ki[x]; if (dx < K.d[j] || (dx === K.d[j] && kx < K.k[j])) { K.d[j] = dx; K.k[j] = kx; } }
          else { km[x] = sk; ki[x] = K.v.length; K.v.push(x); K.d.push(dx); K.k.push(kx); }
        }
      }
      if (mut === 'noK') K.v.length = 0;
      stats.prepended += K.v.length;
      D.batchPrepend(K.v, K.d, K.k, K.v.length);
      lastBp = Bpi;
    }
    stats.relaxBM += relax; stats.inserts += ins;
    // D empty -> successful execution, B' = B (Lemma 3.9 proof); otherwise partial, B' = min(B'_i, B)
    const Bp = D.size === 0 ? B : (ltT(lastBp, B) ? lastBp : B);
    if (Bp !== B) stats.partial++;
    if (mut !== 'noW') for (const x of W) if (um[x] !== su && lt(lab[2 * x], lab[2 * x + 1], x, Bp.d, Bp.k, Bp.v)) { um[x] = su; U.push(x); }
    return { Bp, U };
  }

  function run(src, Bnum) {
    if (stamp > 0x3fffffff) { stamp = 1; for (const a of [wMark, wiMark, rootSt, bcMark, ...uMark.slice(1), ...kMark.slice(1)]) a.fill(0); for (let l = 1; l <= L; l++) DS[l].st.fill(0); }
    resetStats();
    for (let i = 0; i < 2 * n; i++) lab[i] = Infinity;
    if (Bnum > 0) {
      lab[2 * src] = 0; lab[2 * src + 1] = 0; // hop 0, Pred = -1
      bmssp(L, Bnum === Infinity ? TINF : T(Bnum, -1, -1), [src], true); // (B,-1,-1) is below every label of length B
    }
    stats.relax = stats.relaxFP + stats.relaxBC + stats.relaxBM;
    for (let v = 0; v < n; v++) {
      const d = lab[2 * v]; dist[v] = d < Bnum ? d : Infinity;
      if (d !== Infinity && lab[2 * v + 1] >= KMAX) throw new Error('hop count overflow: packed tie-break label no longer exact');
    }
    return dist;
  }
  const pred = (v) => { const kv = lab[2 * v + 1]; return kv === Infinity ? -2 : (kv % KS) - 1; };
  return { sssp: (src) => run(src, Infinity), ssspBounded: (src, B) => run(src, B), stats, params: { k, t, L, n }, pred, dist };
}

export const sssp = (g, src, opts) => makeBmssp(g, opts).sssp(src).slice();
export const ssspBounded = (g, src, B, opts) => makeBmssp(g, opts).ssspBounded(src, B).slice();

// BMSSP on the constant-degree transform: transform once (timed by the caller), map distances back via rep.
export function makeBmsspCD(cd, n, opts) {
  const ctx = makeBmssp(cd.g, opts); const out = new Float64Array(n);
  const map = (d2) => { for (let v = 0; v < n; v++) out[v] = d2[cd.rep[v]]; return out; };
  return { sssp: (src) => map(ctx.sssp(cd.rep[src])), ssspBounded: (src, B) => map(ctx.ssspBounded(cd.rep[src], B)), stats: ctx.stats, params: ctx.params };
}

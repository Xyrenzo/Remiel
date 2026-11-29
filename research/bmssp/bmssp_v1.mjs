// v1 (kept for ablation): unpacked 4-tuple labels (dist, hop, v, pred) in separate arrays. Superseded by bmssp.mjs (v2).
// BMSSP — Duan, Mao, Mao, Shu, Yin, "Breaking the Sorting Barrier for Directed Single-Source Shortest Paths",
// arXiv:2504.17033 v2 (2025). Implemented from the paper (Algorithms 1-3, Lemma 3.3); no third-party code copied.
// Research code for an objective comparison against binary-heap Dijkstra — NOT a production router.
//
// Graph: CSR of research/r3-routing/lexsp.mjs ({ n, fOff, fAdj, to, w }), non-negative integer weights in Float64Array.
// API:   sssp(g, src) -> Float64Array dist;  ssspBounded(g, src, B) -> exact dist for d < B, Infinity otherwise.
//        makeBmssp(g, opts) -> reusable context { sssp, ssspBounded, stats, params }.
//
// Assumption 2.1 (all path lengths distinct) is emulated exactly as the paper prescribes: a path to v is the tuple
// <length, hops, v, Pred[v], ...>, compared lexicographically; with Pred and hop count stored per vertex every
// comparison is O(1): key(v) = (dist[v], hop[v], v, pv[v]). All bounds B, B_i, B'_i and all values in D are such tuples.

const IMAX = 0x7fffffff;

// strict lexicographic comparison of (d, h, v, p) tuples
function lt(d1, h1, v1, p1, d2, h2, v2, p2) {
  return d1 < d2 || (d1 === d2 && (h1 < h2 || (h1 === h2 && (v1 < v2 || (v1 === v2 && p1 < p2)))));
}
const ltT = (a, b) => lt(a.d, a.h, a.v, a.p, b.d, b.h, b.v, b.p);
const T = (d, h, v, p) => ({ d, h, v, p });
const TINF = T(Infinity, 0, 0, 0);

// In-place quickselect on 4 parallel arrays over [lo, hi): afterwards index kth holds the element of rank kth,
// everything in [lo, kth) is smaller, everything in (kth, hi) larger (all keys are distinct).
function select(vs, ds, hs, ps, lo, hi, kth) {
  hi--;
  while (hi > lo) {
    const mid = (lo + hi) >> 1;
    if (lt(ds[mid], hs[mid], vs[mid], ps[mid], ds[lo], hs[lo], vs[lo], ps[lo])) swap(vs, ds, hs, ps, mid, lo);
    if (lt(ds[hi], hs[hi], vs[hi], ps[hi], ds[lo], hs[lo], vs[lo], ps[lo])) swap(vs, ds, hs, ps, hi, lo);
    if (lt(ds[hi], hs[hi], vs[hi], ps[hi], ds[mid], hs[mid], vs[mid], ps[mid])) swap(vs, ds, hs, ps, hi, mid);
    const pd = ds[mid], ph = hs[mid], pv = vs[mid], pp = ps[mid];
    let i = lo, j = hi;
    while (i <= j) {
      while (lt(ds[i], hs[i], vs[i], ps[i], pd, ph, pv, pp)) i++;
      while (lt(pd, ph, pv, pp, ds[j], hs[j], vs[j], ps[j])) j--;
      if (i <= j) { swap(vs, ds, hs, ps, i, j); i++; j--; }
    }
    if (kth <= j) hi = j; else if (kth >= i) lo = i; else return;
  }
}
function swap(vs, ds, hs, ps, a, b) {
  let t = vs[a]; vs[a] = vs[b]; vs[b] = t; t = ds[a]; ds[a] = ds[b]; ds[b] = t;
  t = hs[a]; hs[a] = hs[b]; hs[b] = t; t = ps[a]; ps[a] = ps[b]; ps[b] = t;
}

class Block {
  constructor(id) { this.id = id; this.vs = []; this.ds = []; this.hs = []; this.ps = []; this.ud = 0; this.uh = 0; this.uv = 0; this.up = 0; }
}

// Lemma 3.3 block-based linked-list structure D (one instance per recursion level; keys = vertices).
// D0: batch-prepended blocks (array; FRONT of the sequence = END of the array). D1: inserted blocks sorted by upper
// bound; the "BST over upper bounds" is a sorted array + binary search (O(log) search, O(#blocks) memmove on split).
// Delete is O(1) (swap-with-last inside a block); empty blocks are dropped lazily when they reach the front.
class BlockDS {
  constructor(n, st) { this.st = st; this.bid = new Int32Array(n); this.pos = new Int32Array(n); this.ep = 0; this.size = 0; this.blocks = []; this.d0 = []; this.d1 = []; this.M = 1; this.B = TINF; this.sv = []; this.sd = []; this.sh = []; this.sp = []; this.x = TINF; this.stats = null; }
  newBlock() { const b = new Block(this.blocks.length); this.blocks.push(b); return b; }
  init(M, B, ep) {
    this.M = M; this.B = B; this.ep = ep; this.size = 0; this.blocks = []; this.d0 = [];
    const b = this.newBlock(); b.ud = B.d; b.uh = B.h; b.uv = B.v; b.up = B.p; this.d1 = [b];
  }
  has(v) { return this.st[v] === this.ep; }
  remove(v) {
    const b = this.blocks[this.bid[v]], i = this.pos[v], last = b.vs.length - 1;
    if (i !== last) { const y = b.vs[last]; b.vs[i] = y; b.ds[i] = b.ds[last]; b.hs[i] = b.hs[last]; b.ps[i] = b.ps[last]; this.pos[y] = i; }
    b.vs.pop(); b.ds.pop(); b.hs.pop(); b.ps.pop(); this.st[v] = 0; this.size--;
  }
  append(b, v, d, h, p) { this.pos[v] = b.vs.length; b.vs.push(v); b.ds.push(d); b.hs.push(h); b.ps.push(p); this.st[v] = this.ep; this.bid[v] = b.id; this.size++; }
  insert(v, d, h, p) {
    if (this.st[v] === this.ep) {
      const b = this.blocks[this.bid[v]], i = this.pos[v];
      if (!lt(d, h, v, p, b.ds[i], b.hs[i], v, b.ps[i])) return;
      this.remove(v);
    }
    const d1 = this.d1; let lo = 0, hi = d1.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1, bb = d1[mid]; if (lt(bb.ud, bb.uh, bb.uv, bb.up, d, h, v, p)) lo = mid + 1; else hi = mid; }
    const b = d1[lo]; this.append(b, v, d, h, p);
    if (b.vs.length > this.M) this.split(lo);
  }
  split(idx) {
    const b = this.d1[idx], cnt = b.vs.length, low = cnt >> 1; // first block: elements below the median
    select(b.vs, b.ds, b.hs, b.ps, 0, cnt, low - 1);
    const nb = this.newBlock();
    nb.vs = b.vs.slice(0, low); nb.ds = b.ds.slice(0, low); nb.hs = b.hs.slice(0, low); nb.ps = b.ps.slice(0, low);
    nb.ud = nb.ds[low - 1]; nb.uh = nb.hs[low - 1]; nb.uv = nb.vs[low - 1]; nb.up = nb.ps[low - 1];
    b.vs = b.vs.slice(low); b.ds = b.ds.slice(low); b.hs = b.hs.slice(low); b.ps = b.ps.slice(low);
    for (let i = 0; i < nb.vs.length; i++) { this.bid[nb.vs[i]] = nb.id; this.pos[nb.vs[i]] = i; }
    for (let i = 0; i < b.vs.length; i++) this.pos[b.vs[i]] = i;
    this.d1.splice(idx, 0, nb);
    if (this.stats) this.stats.splits++;
  }
  // L given as 4 scratch arrays (deduplicated by the caller); every value is smaller than all values in D.
  batchPrepend(Lv, Ld, Lh, Lp, len) {
    for (let j = 0; j < len; j++) if (this.st[Lv[j]] === this.ep) this.remove(Lv[j]);
    if (len === 0) return;
    const M = this.M;
    if (len <= M) { const b = this.newBlock(); for (let j = 0; j < len; j++) this.append(b, Lv[j], Ld[j], Lh[j], Lp[j]); this.d0.push(b); return; }
    const cap = Math.ceil(M / 2), ranges = []; if (this.stats) this.stats.bpMulti++;
    const part = (lo, hi) => {
      if (hi - lo <= cap) { ranges.push(lo, hi); return; }
      const mid = (lo + hi) >> 1; select(Lv, Ld, Lh, Lp, lo, hi, mid); part(lo, mid); part(mid, hi);
    };
    part(0, len);
    for (let r = ranges.length - 2; r >= 0; r -= 2) { // push the largest range first so the smallest ends up at the front
      const b = this.newBlock(); for (let j = ranges[r]; j < ranges[r + 1]; j++) this.append(b, Lv[j], Ld[j], Lh[j], Lp[j]); this.d0.push(b);
    }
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
      if (j1 >= d1.length) { const last = d1[d1.length - 1]; last.vs = []; last.ds = []; last.hs = []; last.ps = []; this.d1 = [last]; } else d1.splice(0, j1);
    } else {
      const sv = this.sv, sd = this.sd, sh = this.sh, sp = this.sp; sv.length = sd.length = sh.length = sp.length = 0;
      const gather = (b) => { for (let i = 0; i < b.vs.length; i++) { sv.push(b.vs[i]); sd.push(b.ds[i]); sh.push(b.hs[i]); sp.push(b.ps[i]); } };
      for (let j = d0.length - 1; j > j0; j--) gather(d0[j]);
      for (let j = 0; j < j1; j++) gather(d1[j]);
      select(sv, sd, sh, sp, 0, total, M - 1); if (this.stats) this.stats.pullSelect++;
      S = sv.slice(0, M); for (const v of S) this.remove(v);
      while (d0.length && d0[d0.length - 1].vs.length === 0) d0.pop();
      while (d1.length > 1 && d1[0].vs.length === 0) d1.shift();
    }
    if (this.size === 0) this.x = this.B;
    else {
      let bd = Infinity, bh = 0, bv = 0, bp = 0;
      const scan = (b) => { for (let i = 0; i < b.vs.length; i++) if (lt(b.ds[i], b.hs[i], b.vs[i], b.ps[i], bd, bh, bv, bp)) { bd = b.ds[i]; bh = b.hs[i]; bv = b.vs[i]; bp = b.ps[i]; } };
      for (let j = this.d0.length - 1; j >= 0; j--) if (this.d0[j].vs.length) { scan(this.d0[j]); break; }
      for (let j = 0; j < this.d1.length; j++) if (this.d1[j].vs.length) { scan(this.d1[j]); break; }
      this.x = T(bd, bh, bv, bp);
    }
    if (this.stats) { this.stats.pulls++; this.stats.pulled += S.length; }
    return S;
  }
}

// TupleHeap for BaseCase (binary heap with lazy deletion, keyed by (d,h,v,p)).
class TupleHeap {
  constructor(cap = 64) { this.d = new Float64Array(cap); this.h = new Int32Array(cap); this.v = new Int32Array(cap); this.p = new Int32Array(cap); this.size = 0; }
  grow() { const c = this.d.length * 2; for (const [k, C] of [['d', Float64Array], ['h', Int32Array], ['v', Int32Array], ['p', Int32Array]]) { const a = new C(c); a.set(this[k]); this[k] = a; } }
  push(d, h, v, p) {
    if (this.size === this.d.length) this.grow();
    const D = this.d, H = this.h, V = this.v, P = this.p; let i = this.size++;
    while (i > 0) { const q = (i - 1) >> 1; if (!lt(d, h, v, p, D[q], H[q], V[q], P[q])) break; D[i] = D[q]; H[i] = H[q]; V[i] = V[q]; P[i] = P[q]; i = q; }
    D[i] = d; H[i] = h; V[i] = v; P[i] = p;
  }
  pop() { // returns vertex
    const D = this.d, H = this.h, V = this.v, P = this.p; const top = V[0]; const n = --this.size; if (n === 0) return top;
    const d = D[n], h = H[n], v = V[n], p = P[n]; let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && lt(D[c + 1], H[c + 1], V[c + 1], P[c + 1], D[c], H[c], V[c], P[c])) c++; if (!lt(D[c], H[c], V[c], P[c], d, h, v, p)) break; D[i] = D[c]; H[i] = H[c]; V[i] = V[c]; P[i] = P[c]; i = c; }
    D[i] = d; H[i] = h; V[i] = v; P[i] = p; return top;
  }
}

export function params(n) {
  const lg = Math.log2(Math.max(2, n)), c = Math.cbrt(lg);
  const k = Math.max(1, Math.floor(c + 1e-9)), t = Math.max(1, Math.floor(c * c + 1e-9));
  return { k, t, L: Math.max(1, Math.ceil(lg / t - 1e-9)) };
}

// opts: { k, t, L } overrides (testing); pruneComplete (default true): after U_i returns, delete U_i from D
// (see R7 §1.6 — needed for Lemma 3.10/Remark 3.8 to hold literally); debug: check internal invariants.
export function makeBmssp(g, opts = {}) {
  const { n, fOff, fAdj, to, w } = g;
  const P0 = params(n); const k = opts.k ?? P0.k, t = opts.t ?? P0.t, L = opts.L ?? Math.max(1, Math.ceil(Math.log2(Math.max(2, n)) / t - 1e-9));
  const prune = opts.pruneComplete ?? true, debug = !!opts.debug, mut = opts.mutate ?? '';
  const dist = new Float64Array(n), hop = new Int32Array(n), pv = new Int32Array(n), pe = new Int32Array(n);
  const wMark = new Int32Array(n), wiMark = new Int32Array(n), rootSt = new Int32Array(n), rootOf = new Int32Array(n), cnt = new Int32Array(n), bcMark = new Int32Array(n);
  const uMark = [], kMark = [], kIdx = [], DS = [], Kbuf = [];
  for (let l = 0; l <= L; l++) {
    uMark.push(new Int32Array(n));
    if (l >= 1) { kMark.push(new Int32Array(n)); kIdx.push(new Int32Array(n)); DS.push(new BlockDS(n, new Int32Array(n))); Kbuf.push({ v: [], d: [], h: [], p: [] }); }
    else { kMark.push(null); kIdx.push(null); DS.push(null); Kbuf.push(null); }
  }
  const heap = new TupleHeap(64); const pathBuf = [];
  let stamp = 1;
  const stats = { relax: 0, relaxFP: 0, relaxBC: 0, relaxBM: 0, calls: new Array(L + 1).fill(0), partial: 0, pivots: 0, fpEarly: 0, inserts: 0, prepended: 0, pulls: 0, pulled: 0, splits: 0, pruned: 0, bpMulti: 0, pullSelect: 0 };
  for (let l = 1; l <= L; l++) DS[l].stats = stats;
  const resetStats = () => { for (const key of Object.keys(stats)) if (key === 'calls') stats.calls.fill(0); else stats[key] = 0; };
  const tup = (v) => T(dist[v], hop[v], v, pv[v]);
  const fail = (msg) => { throw new Error('BMSSP invariant: ' + msg); };

  function baseCase(B, S) {
    if (debug && S.length !== 1) fail('base case |S| != 1');
    const x = S[0], sb = ++stamp; let relax = 0;
    heap.size = 0; heap.push(dist[x], hop[x], x, pv[x]);
    const U0 = [x]; bcMark[x] = sb; const done = ++stamp;
    while (heap.size > 0 && U0.length < k + 1) {
      const u = heap.pop();
      if (bcMark[u] === done) continue; // already extracted (lazy deletion)
      if (bcMark[u] !== sb) U0.push(u);
      bcMark[u] = done;
      const du = dist[u], nh = hop[u] + 1;
      for (let i = fOff[u], end = fOff[u + 1]; i < end; i++) {
        const e = fAdj[i], v = to[e], nd = du + w[e]; relax++;
        const dv = dist[v];
        if ((nd < dv || (nd === dv && (nh < hop[v] || (nh === hop[v] && u <= pv[v])))) && lt(nd, nh, v, u, B.d, B.h, B.v, B.p)) {
          dist[v] = nd; hop[v] = nh; pv[v] = u; pe[v] = e;
          if (bcMark[v] !== done) heap.push(nd, nh, v, u);
        }
      }
    }
    stats.relaxBC += relax;
    if (mut === 'baseK' && U0.length > k) U0.length = k;
    if (U0.length <= k) return { Bp: B, U: U0 };
    let mi = 0; for (let i = 1; i < U0.length; i++) { const a = U0[i], b = U0[mi]; if (lt(dist[b], hop[b], b, pv[b], dist[a], hop[a], a, pv[a])) mi = i; }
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
        const u = prev[a], du = dist[u], nh = hop[u] + 1;
        for (let i = fOff[u], end = fOff[u + 1]; i < end; i++) {
          const e = fAdj[i], v = to[e], nd = du + w[e]; relax++;
          const dv = dist[v];
          if (nd < dv || (nd === dv && (nh < hop[v] || (nh === hop[v] && u <= pv[v])))) {
            dist[v] = nd; hop[v] = nh; pv[v] = u; pe[v] = e;
            if (lt(nd, nh, v, u, B.d, B.h, B.v, B.p)) {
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
    // forest F on W: parent(x) = pv[x] when that edge is tight in the tuple order and pv[x] is in W
    const sr = ++stamp;
    for (let a = 0; a < W.length; a++) {
      let x = W[a]; if (rootSt[x] === sr) continue;
      pathBuf.length = 0; let r;
      for (;;) {
        if (rootSt[x] === sr) { r = rootOf[x]; break; }
        pathBuf.push(x); const p = pv[x];
        if (p >= 0 && p !== IMAX && wMark[p] === sw && dist[x] === dist[p] + w[pe[x]] && hop[x] === hop[p] + 1) x = p; else { r = x; break; }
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
    for (const x of P) D.insert(x, dist[x], hop[x], pv[x]);
    stats.inserts += P.length;
    const um = uMark[l], km = kMark[l], ki = kIdx[l], K = Kbuf[l];
    const su = ++stamp; const U = [];
    const limit = top ? Infinity : k * 2 ** (l * t);
    let lastBp = B, relax = 0, ins = 0;
    while (U.length < limit && D.size > 0) {
      const Si = D.pull(); let Bi = D.x;
      if (mut === 'pullBoundMax' && Si.length) { let mx = Si[0]; for (const x of Si) if (lt(dist[mx], hop[mx], mx, pv[mx], dist[x], hop[x], x, pv[x])) mx = x; Bi = tup(mx); }
      if (debug) { if (Si.length > M) fail('pull > M'); for (const x of Si) if (!lt(dist[x], hop[x], x, pv[x], Bi.d, Bi.h, Bi.v, Bi.p)) fail('pulled value >= x'); }
      const r = bmssp(l - 1, Bi, Si, false); const Bpi = r.Bp, Ui = r.U;
      for (let a = 0; a < Ui.length; a++) { const u = Ui[a]; if (um[u] !== su) { um[u] = su; U.push(u); } if (prune && D.st[u] === D.ep) { D.remove(u); stats.pruned++; } }
      const sk = ++stamp; K.v.length = K.d.length = K.h.length = K.p.length = 0;
      for (let a = 0; a < Ui.length; a++) {
        const u = Ui[a], du = dist[u], nh = hop[u] + 1;
        for (let i = fOff[u], end = fOff[u + 1]; i < end; i++) {
          const e = fAdj[i], v = to[e], nd = du + w[e]; relax++;
          const dv = dist[v];
          if (nd < dv || (nd === dv && (nh < hop[v] || (nh === hop[v] && u <= pv[v])))) {
            dist[v] = nd; hop[v] = nh; pv[v] = u; pe[v] = e;
            if (!lt(nd, nh, v, u, Bi.d, Bi.h, Bi.v, Bi.p)) { if (lt(nd, nh, v, u, B.d, B.h, B.v, B.p)) { D.insert(v, nd, nh, u); ins++; } }
            else if (!lt(nd, nh, v, u, Bpi.d, Bpi.h, Bpi.v, Bpi.p)) {
              if (km[v] === sk) { const j = ki[v]; if (lt(nd, nh, v, u, K.d[j], K.h[j], v, K.p[j])) { K.d[j] = nd; K.h[j] = nh; K.p[j] = u; } }
              else { km[v] = sk; ki[v] = K.v.length; K.v.push(v); K.d.push(nd); K.h.push(nh); K.p.push(u); }
            }
          }
        }
      }
      if (mut !== 'noPrependS') for (const x of Si) {
        const dx = dist[x], hx = hop[x], px = pv[x];
        if (!lt(dx, hx, x, px, Bpi.d, Bpi.h, Bpi.v, Bpi.p) && lt(dx, hx, x, px, Bi.d, Bi.h, Bi.v, Bi.p)) {
          if (km[x] === sk) { const j = ki[x]; if (lt(dx, hx, x, px, K.d[j], K.h[j], x, K.p[j])) { K.d[j] = dx; K.h[j] = hx; K.p[j] = px; } }
          else { km[x] = sk; ki[x] = K.v.length; K.v.push(x); K.d.push(dx); K.h.push(hx); K.p.push(px); }
        }
      }
      if (mut === 'noK') K.v.length = 0;
      stats.prepended += K.v.length;
      D.batchPrepend(K.v, K.d, K.h, K.p, K.v.length);
      lastBp = Bpi;
    }
    stats.relaxBM += relax; stats.inserts += ins;
    // D empty -> successful execution, B' = B (Lemma 3.9 proof); otherwise partial, B' = min(B'_i, B)
    const Bp = D.size === 0 ? B : (ltT(lastBp, B) ? lastBp : B);
    if (Bp !== B) stats.partial++;
    if (mut !== 'noW') for (const x of W) if (um[x] !== su && lt(dist[x], hop[x], x, pv[x], Bp.d, Bp.h, Bp.v, Bp.p)) { um[x] = su; U.push(x); }
    return { Bp, U };
  }

  function run(src, Bnum) {
    if (stamp > 0x3fffffff) { stamp = 1; for (const a of [wMark, wiMark, rootSt, bcMark, ...uMark, ...kMark.slice(1)]) a.fill(0); for (let l = 1; l <= L; l++) DS[l].st.fill(0); }
    resetStats();
    dist.fill(Infinity); hop.fill(IMAX); pv.fill(IMAX); pe.fill(-1);
    if (!(Bnum > 0)) return dist;
    dist[src] = 0; hop[src] = 0; pv[src] = -1;
    const B = Bnum === Infinity ? TINF : T(Bnum, -1, -1, -2); // (B,-1,-1,-2) is below every tuple with length B
    bmssp(L, B, [src], true);
    stats.relax = stats.relaxFP + stats.relaxBC + stats.relaxBM;
    if (Bnum !== Infinity) for (let v = 0; v < n; v++) if (dist[v] >= Bnum) dist[v] = Infinity;
    return dist;
  }
  return { sssp: (src) => run(src, Infinity), ssspBounded: (src, B) => run(src, B), stats, params: { k, t, L, n }, dist, hop, pv };
}

export const sssp = (g, src, opts) => makeBmssp(g, opts).sssp(src).slice();
export const ssspBounded = (g, src, B, opts) => makeBmssp(g, opts).ssspBounded(src, B).slice();

// BMSSP on the constant-degree transform: transform once (timed by the caller), map distances back via rep.
export function makeBmsspCD(cd, n, opts) {
  const ctx = makeBmssp(cd.g, opts); const out = new Float64Array(n);
  const map = (d2) => { for (let v = 0; v < n; v++) out[v] = d2[cd.rep[v]]; return out; };
  return { sssp: (src) => map(ctx.sssp(cd.rep[src])), ssspBounded: (src, B) => map(ctx.ssspBounded(cd.rep[src], B)), stats: ctx.stats, params: ctx.params };
}

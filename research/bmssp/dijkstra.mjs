// Baseline: binary-heap Dijkstra with lazy deletion. The heap is a verbatim copy of the Heap class in
// research/r3-routing/lexsp.mjs (not exported there); the search is the forward version of R3's reverseDijkstra.
// Optional bound B: returns exact d(v) for d(v) < B and Infinity otherwise (same contract as ssspBounded).

export class Heap {
  constructor(cap = 1024) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.size = 0; }
  push(key, val) {
    if (this.size === this.k.length) { const k2 = new Float64Array(this.size * 2); k2.set(this.k); this.k = k2; const v2 = new Int32Array(this.size * 2); v2.set(this.v); this.v = v2; }
    let i = this.size++; const K = this.k, V = this.v;
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = val;
  }
  pop() {
    const K = this.k, V = this.v; const topV = V[0]; this.lastKey = K[0];
    const n = --this.size; if (n === 0) return topV;
    const key = K[n], val = V[n]; let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= key) break; K[i] = K[c]; V[i] = V[c]; i = c; }
    K[i] = key; V[i] = val; return topV;
  }
}

// Reusable context: arrays allocated once; each query re-initialises them in O(n) (same as BMSSP).
export function makeDijkstra(g) {
  const { n, fOff, fAdj, to, w } = g;
  const dist = new Float64Array(n), done = new Uint8Array(n), h = new Heap(1024);
  const stats = { relax: 0, pushes: 0, settled: 0 };
  function run(src, B = Infinity) {
    dist.fill(Infinity); done.fill(0); h.size = 0;
    let relax = 0, pushes = 0, settled = 0;
    if (0 < B) { dist[src] = 0; h.push(0, src); pushes++; }
    while (h.size) {
      const u = h.pop(), d = h.lastKey;
      if (done[u]) continue;
      done[u] = 1; settled++;
      for (let i = fOff[u], end = fOff[u + 1]; i < end; i++) {
        const e = fAdj[i], v = to[e], nd = d + w[e]; relax++;
        if (nd < dist[v] && nd < B) { dist[v] = nd; h.push(nd, v); pushes++; }
      }
    }
    stats.relax = relax; stats.pushes = pushes; stats.settled = settled;
    return dist;
  }
  return { sssp: (src) => run(src, Infinity), ssspBounded: (src, B) => run(src, B), stats, dist };
}

export const dijkstra = (g, src, B = Infinity) => makeDijkstra(g).ssspBounded(src, B).slice();

// Output-sensitive bounded Dijkstra (version stamps instead of O(n) re-initialisation): O(m_B + n_B log n_B) per query.
// Returns the list of settled vertices (d < B); their distances are in .dist (valid only for listed vertices).
export function makeDijkstraLazy(g) {
  const { n, fOff, fAdj, to, w } = g;
  const dist = new Float64Array(n), ver = new Int32Array(n), done = new Int32Array(n), h = new Heap(1024), reached = [];
  const stats = { relax: 0 }; let cur = 0;
  function bounded(src, B) {
    cur++; h.size = 0; reached.length = 0; let relax = 0;
    if (0 < B) { ver[src] = cur; dist[src] = 0; h.push(0, src); }
    while (h.size) {
      const u = h.pop(), d = h.lastKey; if (done[u] === cur) continue; done[u] = cur; reached.push(u);
      for (let i = fOff[u], end = fOff[u + 1]; i < end; i++) { const e = fAdj[i], v = to[e], nd = d + w[e]; relax++; if (nd < B && (ver[v] !== cur || nd < dist[v])) { ver[v] = cur; dist[v] = nd; h.push(nd, v); } }
    }
    stats.relax = relax; return reached;
  }
  return { bounded, dist, stats };
}

// Optional baseline: Dijkstra with a monotone radix heap (Ahuja, Mehlhorn, Orlin, Tarjan 1990) for integer keys < 2^53,
// lazy deletion. Bucket of key = bit length of (key XOR last_extracted); 54 buckets. Uses integrality of the weights
// (outside the comparison-addition model of BMSSP) - included only as context for "breaking the sorting barrier".
export function makeDijkstraRadix(g) {
  const { n, fOff, fAdj, to, w } = g; const TWO32 = 4294967296, NB = 54;
  const dist = new Float64Array(n), done = new Uint8Array(n); const bk = [], bv = []; for (let i = 0; i < NB; i++) { bk.push([]); bv.push([]); }
  let last = 0, size = 0, popKey = 0;
  const bucketOf = (key) => {
    if (key === last) return 0;
    const hx = Math.floor(key / TWO32) ^ Math.floor(last / TWO32);
    if (hx !== 0) return 64 - Math.clz32(hx);
    return 32 - Math.clz32(((key % TWO32) ^ (last % TWO32)) >>> 0);
  };
  const push = (key, v) => { const b = bucketOf(key); bk[b].push(key); bv[b].push(v); size++; };
  const pop = () => {
    if (bk[0].length === 0) {
      let i = 1; while (bk[i].length === 0) i++;
      const K = bk[i], V = bv[i]; let mn = K[0]; for (let j = 1; j < K.length; j++) if (K[j] < mn) mn = K[j];
      last = mn; bk[i] = []; bv[i] = [];
      for (let j = 0; j < K.length; j++) { const b = bucketOf(K[j]); bk[b].push(K[j]); bv[b].push(V[j]); }
    }
    size--; popKey = bk[0].pop(); return bv[0].pop();
  };
  const stats = { relax: 0 };
  function run(src, B = Infinity) {
    dist.fill(Infinity); done.fill(0); for (let i = 0; i < NB; i++) { bk[i].length = 0; bv[i].length = 0; } last = 0; size = 0;
    let relax = 0;
    if (0 < B) { dist[src] = 0; push(0, src); }
    while (size) {
      const u = pop(), d = popKey; if (done[u]) continue; done[u] = 1;
      for (let i = fOff[u], end = fOff[u + 1]; i < end; i++) { const e = fAdj[i], v = to[e], nd = d + w[e]; relax++; if (nd < dist[v] && nd < B) { dist[v] = nd; push(nd, v); } }
    }
    stats.relax = relax; return dist;
  }
  return { sssp: (src) => run(src, Infinity), ssspBounded: (src, B) => run(src, B), stats, dist };
}

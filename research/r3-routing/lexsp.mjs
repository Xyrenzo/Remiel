// R3 PoC: exact lexicographic shortest path (SafeTrip router core). Research code, not production.
// Length units: integer nano-km (round(len_km * 1e9)), stored in Float64Array (exact while < 2^53).

export const SCALE = 1e9;
// minutes per km = 60/speed -> in "half-units": 120/speed is an integer for 60/40/30/15 km/h
export const HALF_MIN_PER_KM = { asphalt: 2, gravel: 3, dirt: 4, offroad: 8 }; // time2 = len_nkm * k  => minutes = time2 / (2*SCALE)

export const ordinal = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // UTF-16 code-unit order (== code point for BMP)

export function toFixedLen(len) {
  if (typeof len !== 'number' || !Number.isFinite(len) || len < 0) throw new Error(`bad length ${len}`);
  const v = Math.round(len * SCALE);
  if (!Number.isSafeInteger(v)) throw new Error(`length overflow ${len}`);
  return v;
}

// edges: [{id:string, from:string, to:string, len:number(km)}]
export function buildGraph(edges, cmp = ordinal) {
  const nodeIdx = new Map(); const nodeName = [];
  const nid = (x) => { let i = nodeIdx.get(x); if (i === undefined) { i = nodeName.length; nodeIdx.set(x, i); nodeName.push(x); } return i; };
  const m = edges.length;
  const from = new Int32Array(m), to = new Int32Array(m), w = new Float64Array(m);
  for (let e = 0; e < m; e++) { from[e] = nid(edges[e].from); to[e] = nid(edges[e].to); w[e] = toFixedLen(edges[e].len); }
  const n = nodeName.length;
  // edge rank by ID comparator; duplicate IDs are an input error
  const order = Array.from({ length: m }, (_, i) => i).sort((a, b) => cmp(edges[a].id, edges[b].id));
  const rank = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    if (i > 0 && cmp(edges[order[i - 1]].id, edges[order[i]].id) === 0) throw new Error(`duplicate edge id ${edges[order[i]].id}`);
    rank[order[i]] = i;
  }
  // forward CSR, each adjacency list sorted by rank (greedy takes first tight edge)
  const fOff = new Int32Array(n + 1), rOff = new Int32Array(n + 1);
  for (let e = 0; e < m; e++) { fOff[from[e] + 1]++; rOff[to[e] + 1]++; }
  for (let i = 0; i < n; i++) { fOff[i + 1] += fOff[i]; rOff[i + 1] += rOff[i]; }
  const fAdj = new Int32Array(m), rAdj = new Int32Array(m);
  const fp = fOff.slice(0, n), rp = rOff.slice(0, n);
  for (const e of order) fAdj[fp[from[e]]++] = e;           // iterating in rank order => lists sorted by rank
  for (let e = 0; e < m; e++) rAdj[rp[to[e]]++] = e;
  return { n, m, nodeIdx, nodeName, from, to, w, rank, fOff, fAdj, rOff, rAdj, edges };
}

// binary min-heap with lazy deletion
class Heap {
  constructor(cap = 1024) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.size = 0; }
  push(key, val) {
    if (this.size === this.k.length) { const k2 = new Float64Array(this.size * 2); k2.set(this.k); this.k = k2; const v2 = new Int32Array(this.size * 2); v2.set(this.v); this.v = v2; }
    let i = this.size++; const K = this.k, V = this.v;
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = val;
  }
  pop() { // returns val; key in this.lastKey
    const K = this.k, V = this.v; const topV = V[0]; this.lastKey = K[0];
    const n = --this.size; if (n === 0) return topV;
    const key = K[n], val = V[n]; let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= key) break; K[i] = K[c]; V[i] = V[c]; i = c; }
    K[i] = key; V[i] = val; return topV;
  }
}

// Distances TO t over reversed edges. If stopAt>=0, stop once every vertex with dist <= dist[stopAt] is settled.
export function reverseDijkstra(g, t, stopAt = -1, W = g.w) {
  const dist = new Float64Array(g.n).fill(Infinity); const done = new Uint8Array(g.n);
  const h = new Heap(); dist[t] = 0; h.push(0, t); let bound = Infinity, settled = 0;
  while (h.size) {
    const u = h.pop(), d = h.lastKey;
    if (done[u]) continue; if (d > bound) break;
    done[u] = 1; settled++;
    if (u === stopAt) bound = d;
    for (let i = g.rOff[u], end = g.rOff[u + 1]; i < end; i++) {
      const e = g.rAdj[i], x = g.from[e], nd = d + W[e];
      if (nd < dist[x]) { dist[x] = nd; h.push(nd, x); }
    }
  }
  return { dist, settled };
}

// Lexicographically-first shortest simple path s->t. Returns {lenFixed, edges:[edgeIndex]} or null.
export function lexShortest(g, s, t, W = g.w) {
  if (s === t) return { lenFixed: 0, edges: [], fallback: false };
  const { dist } = reverseDijkstra(g, t, s, W);
  if (dist[s] === Infinity) return null;
  const path = []; const seen = new Uint8Array(g.n); seen[s] = 1; let u = s;
  while (u !== t) {
    let chosen = -1;
    for (let i = g.fOff[u], end = g.fOff[u + 1]; i < end; i++) { const e = g.fAdj[i]; if (W[e] + dist[g.to[e]] === dist[u]) { chosen = e; break; } }
    const v = g.to[chosen];
    if (seen[v]) return lexFallback(g, s, t, dist, W); // only possible with a zero-length tight cycle
    seen[v] = 1; path.push(chosen); u = v;
  }
  return { lenFixed: dist[s], edges: path, fallback: false };
}

// Zero-length-cycle case: greedy + feasibility oracle (reach t in tight subgraph avoiding visited). O(n*m) worst.
function lexFallback(g, s, t, dist, W) {
  const tight = (e) => W[e] + dist[g.to[e]] === dist[g.from[e]];
  const vis = new Uint8Array(g.n); vis[s] = 1; let u = s; const path = [];
  const canReach = (v) => {
    if (v === t) return true; const mark = new Uint8Array(g.n); mark[v] = 1; const st = [v];
    while (st.length) { const x = st.pop(); for (let i = g.fOff[x]; i < g.fOff[x + 1]; i++) { const e = g.fAdj[i], y = g.to[e]; if (!tight(e) || vis[y] || mark[y]) continue; if (y === t) return true; mark[y] = 1; st.push(y); } }
    return false;
  };
  while (u !== t) {
    let chosen = -1;
    for (let i = g.fOff[u]; i < g.fOff[u + 1]; i++) { const e = g.fAdj[i], v = g.to[e]; if (tight(e) && !vis[v] && canReach(v)) { chosen = e; break; } }
    if (chosen < 0) throw new Error('invariant broken');
    u = g.to[chosen]; vis[u] = 1; path.push(chosen);
  }
  return { lenFixed: dist[s], edges: path, fallback: true };
}

// Exact drive time for a path: returns minutes as exact rational numerator over (2*SCALE)
export function driveTime2(g, edgeIdx, surfaceOf) { let t2 = 0; for (const e of edgeIdx) t2 += g.w[e] * HALF_MIN_PER_KM[surfaceOf(e)]; return t2; }

// Time-bounded forward Dijkstra (search area): all positions reachable within budget T (same units as Wt).
// Returns reached nodes and edge intervals [0, frac] measured from the edge tail.
export function timeBoundedReach(g, s, T, Wt) {
  const dist = new Float64Array(g.n).fill(Infinity); const done = new Uint8Array(g.n); const h = new Heap();
  dist[s] = 0; h.push(0, s); const nodes = []; const intervals = [];
  while (h.size) {
    const u = h.pop(), d = h.lastKey; if (done[u]) continue; if (d > T) break; done[u] = 1; nodes.push(u);
    for (let i = g.fOff[u]; i < g.fOff[u + 1]; i++) {
      const e = g.fAdj[i], v = g.to[e], nd = d + Wt[e];
      if (nd <= T) { intervals.push([e, 1]); if (nd < dist[v]) { dist[v] = nd; h.push(nd, v); } }
      else intervals.push([e, Wt[e] > 0 ? (T - d) / Wt[e] : 1]);
    }
  }
  return { dist, nodes, intervals };
}

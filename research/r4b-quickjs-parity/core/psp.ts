// Mini stand-in for packages/core PSP client logic: pure, no I/O, erasable TS only.
export type Net = 'validated' | 'unvalidated' | 'none';
export interface Sample { t: number; rsrp: number | null; net: Net; lat: number; lon: number; km_to_nocov: number | null }
export interface State { mode: 'idle' | 'tracking' | 'degraded' | 'offline'; ewma: number | null; hist: Array<[number, number]>; seq: number; lastAck: number; nextSyncAt: number; checkpointSent: boolean }
export type Effect =
  | { kind: 'enqueue'; seq: number; payload: { type: 'ping' | 'checkpoint'; t: number; lat: number; lon: number; rsrp: number | null } }
  | { kind: 'flush'; upToSeq: number }
  | { kind: 'schedule_sample'; atMs: number }
  | { kind: 'notify'; text: string };
export const initial = (): State => ({ mode: 'tracking', ewma: null, hist: [], seq: 0, lastAck: 0, nextSyncAt: 0, checkpointSent: false });
const ALPHA = 0.3;
function slopePer10s(h: Array<[number, number]>): number {
  if (h.length < 3) return 0;
  const n = h.length; let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of h) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const d = n * sxx - sx * sx; return d === 0 ? 0 : ((n * sxy - sx * sy) / d) * 10000;
}
export function step(s0: State, e: Sample): { state: State; effects: Effect[] } {
  const s: State = { ...s0, hist: s0.hist.filter(([t]) => e.t - t <= 120000) };
  const fx: Effect[] = [];
  if (e.rsrp !== null) { s.ewma = s.ewma === null ? e.rsrp : ALPHA * e.rsrp + (1 - ALPHA) * s.ewma; s.hist.push([e.t, e.rsrp]); }
  const slope = slopePer10s(s.hist);
  const mapRisk = e.km_to_nocov !== null && e.km_to_nocov <= 2;
  const sigRisk = s.ewma !== null && (s.ewma < -110 || (slope < -1.5 && s.ewma < -100));
  s.mode = e.net === 'none' ? 'offline' : (mapRisk || sigRisk) ? 'degraded' : 'tracking';
  const period = s.mode === 'degraded' ? 15000 : 60000;
  if ((mapRisk || sigRisk) && !s.checkpointSent && e.net !== 'none') {
    s.seq += 1; s.checkpointSent = true;
    fx.push({ kind: 'enqueue', seq: s.seq, payload: { type: 'checkpoint', t: e.t, lat: e.lat, lon: e.lon, rsrp: e.rsrp } });
    fx.push({ kind: 'flush', upToSeq: s.seq });
    fx.push({ kind: 'notify', text: 'Checkpoint sent: coverage loss expected in ' + (e.km_to_nocov ?? -1).toFixed(1) + ' km' });
  } else if (e.t >= s.nextSyncAt) {
    s.seq += 1; s.nextSyncAt = e.t + period;
    fx.push({ kind: 'enqueue', seq: s.seq, payload: { type: 'ping', t: e.t, lat: e.lat, lon: e.lon, rsrp: e.rsrp } });
    if (e.net === 'validated') fx.push({ kind: 'flush', upToSeq: s.seq });
  }
  if (!mapRisk && !sigRisk) s.checkpointSent = false;
  fx.push({ kind: 'schedule_sample', atMs: e.t + (s.mode === 'degraded' ? 5000 : 10000) });
  return { state: s, effects: fx };
}
// Reachability stand-in: Dijkstra with time budget on a synthetic graph (binary heap).
export function reach(n: number, m: number, seed: number, budget: number): { settled: number; checksum: number } {
  let x = seed >>> 0; const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const head = new Int32Array(n).fill(-1), nxt = new Int32Array(m), to = new Int32Array(m), w = new Float64Array(m);
  for (let i = 0; i < m; i++) { const u = i < n ? i : Math.floor(rnd() * n); const v = i < n ? (i + 1) % n : Math.floor(rnd() * n); to[i] = v; w[i] = 1 + Math.floor(rnd() * 600); nxt[i] = head[u]; head[u] = i; }
  const dist = new Float64Array(n).fill(Infinity); dist[0] = 0; const hk: number[] = [0], hv: number[] = [0];
  const push = (k: number, v: number) => { hk.push(k); hv.push(v); let i = hk.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= hk[i]) break; [hk[p], hk[i]] = [hk[i], hk[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p; } };
  const pop = (): [number, number] => { const k = hk[0], v = hv[0]; const lk = hk.pop()!, lv = hv.pop()!; if (hk.length) { hk[0] = lk; hv[0] = lv; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let s = i; if (l < hk.length && hk[l] < hk[s]) s = l; if (r < hk.length && hk[r] < hk[s]) s = r; if (s === i) break; [hk[s], hk[i]] = [hk[i], hk[s]]; [hv[s], hv[i]] = [hv[i], hv[s]]; i = s; } } return [k, v]; };
  let settled = 0, checksum = 0;
  while (hk.length) { const [d, u] = pop(); if (d > dist[u]) continue; if (d > budget) break; settled++; checksum = (checksum + d * (u % 97)) % 1000000007;
    for (let e = head[u]; e !== -1; e = nxt[e]) { const nd = d + w[e]; if (nd < dist[to[e]]) { dist[to[e]] = nd; push(nd, to[e]); } } }
  return { settled, checksum };
}
export function simulate(nSamples: number): string {
  let s = initial(); const log: Effect[][] = [];
  for (let i = 0; i < nSamples; i++) {
    const t = i * 10000; const rsrp = i < 30 ? -85 - i * 0.2 : i < 60 ? -91 - (i - 30) * 0.9 : null;
    const net: Net = i < 62 ? 'validated' : 'none'; const km = 5 - i * 0.05;
    const r = step(s, { t, rsrp, net, lat: 43.6 + i * 1e-4, lon: 51.2 + i * 1e-4, km_to_nocov: km > 0 ? Math.round(km * 100) / 100 : 0 });
    s = r.state; log.push(r.effects);
  }
  return JSON.stringify({ final: s, effects: log });
}

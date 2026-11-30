// Exports the Aktau -> Bozzhyra route (computed by the REMIEL CLI, read-only) plus
// coverage gaps, search-zone edges and region bbox into src/data/route.json.
// Usage (from repo root):
//   node apps/cli/src/main.ts assess --trips video/remotion/scripts/route-trip.jsonl --out <tmp>/assess.jsonl
//   node video/remotion/scripts/export-route.mjs <tmp>/assess.jsonl
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const assess = JSON.parse(readFileSync(process.argv[2], 'utf8').split('\n')[0]);
const seg = assess.segments[0];
const roads = JSON.parse(readFileSync(resolve(repo, 'data/geo/roads.geojson'), 'utf8'));
const byId = new Map();
const adj = new Map();
for (const f of roads.features) {
  const p = f.properties; if (!p || !p.id) continue;
  byId.set(p.id, f);
  if (!adj.has(p.from)) adj.set(p.from, []);
  adj.get(p.from).push(f);
}
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const coords = []; const flags = []; // per point: no_coverage of edge ending at that point
let km = 0; const kms = [];
const hav = (a, b) => { const R = 6371, t = Math.PI / 180; const dLa = (b[1] - a[1]) * t, dLo = (b[0] - a[0]) * t; const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[1] * t) * Math.cos(b[1] * t) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
for (const id of seg.edges) {
  const f = byId.get(id); if (!f) throw new Error('edge ' + id);
  const c = f.geometry.coordinates;
  for (let i = coords.length ? 1 : 0; i < c.length; i++) {
    if (coords.length) km += hav(coords[coords.length - 1], c[i]);
    coords.push(c[i]); kms.push(km);
    flags.push({ nc: !!f.properties.no_coverage, s: f.properties.surface || 'unknown' });
  }
}
// first long no-coverage stretch: find last covered point before the longest no_coverage run
let best = { a: 0, b: 0 }; let cur = null;
for (let i = 0; i < flags.length; i++) {
  if (flags[i].nc) { if (cur === null) cur = i; if (kms[i] - kms[cur] > kms[best.b] - kms[best.a]) best = { a: cur, b: i }; }
  else cur = null;
}
const lastIdx = Math.max(0, best.a - 1);
// search zone: edges reachable from the last point's node within ~45 km of driving (visualisation)
const lastPt = coords[lastIdx];
let startNode = null; let bestD = 1e9;
for (const id of seg.edges) { const f = byId.get(id); const d = hav(f.geometry.coordinates[0], lastPt); if (d < bestD) { bestD = d; startNode = f.properties.from; } }
const dist = new Map([[startNode, 0]]); const q = [[0, startNode]]; const zone = [];
const LIMIT = Number(process.env.ZONE_KM || 30);
while (q.length) {
  q.sort((a, b) => a[0] - b[0]); const [d, n] = q.shift();
  if (d > (dist.get(n) ?? 1e9)) continue;
  for (const f of adj.get(n) || []) {
    const nd = d + f.properties.length_km; if (nd > LIMIT) continue;
    if (f.properties.id.endsWith('_f') || !byId.has(f.properties.id.replace(/_r$/, '_f'))) zone.push({ d: Math.round(nd * 10) / 10, c: f.geometry.coordinates.filter((_, i, a) => i === 0 || i === a.length - 1 || i % 3 === 0).map(([x, y]) => [r4(x), r4(y)]) });
    if (nd < (dist.get(f.properties.to) ?? 1e9)) { dist.set(f.properties.to, nd); q.push([nd, f.properties.to]); }
  }
}
// simplify route for rendering (keep ~1 point per 150 m)
const out = []; let lastKm = -1;
for (let i = 0; i < coords.length; i++) if (kms[i] - lastKm > 0.15 || i === coords.length - 1 || i === lastIdx) { out.push([r5(coords[i][0]), r5(coords[i][1]), Math.round(kms[i] * 10) / 10, flags[i].nc ? 1 : 0, ['asphalt', 'paved', 'concrete'].includes(flags[i].s) ? 0 : 1]); lastKm = kms[i]; }
const fuel = JSON.parse(readFileSync(resolve(repo, 'data/geo/poi_fuel.geojson'), 'utf8')).features.map((f) => f.geometry.coordinates).filter(Boolean);
const minFuel = (pt) => Math.min(...fuel.map((c) => hav(c, pt)));
const fuelNear = out.filter((p) => p[2] > 30 && minFuel(p) < 0.3).length;
const lastFuelKm = Math.max(0, ...out.filter((p) => minFuel(p) < 0.3).map((p) => p[2]));
const outName = process.argv[3] || 'route.json';
const res = {
  source: 'safetrip assess (REMIEL CLI), graph data/geo/roads.geojson (OSM 27.11.2026)',
  from: { name: 'Актау', node: '1975554977' }, to: { node: seg.to },
  distance_km: seg.distance_km, drive_min: seg.drive_min, start_at: '2026-11-30T16:00:00+05:00', arrive_at: seg.arrive_at,
  factors: assess.factors.map((f) => ({ code: f.code, evidence: f.evidence })),
  lastPointKm: Math.round(kms[lastIdx] * 10) / 10, gap: { fromKm: Math.round(kms[best.a] * 10) / 10, toKm: Math.round(kms[best.b] * 10) / 10 },
  fuelPointsAlongRouteAfter30km: fuelNear, lastFuelKm,
  points: out, // [lon, lat, km, noCoverage, unpaved]
  searchZone: zone,
};
writeFileSync(resolve(here, '../src/data/' + outName), JSON.stringify(res));
console.log('points', out.length, 'zone edges', zone.length, 'gap', res.gap, 'last', res.lastPointKm, 'fuelNear', fuelNear, 'lastFuelKm', lastFuelKm, 'bytes', JSON.stringify(res).length);

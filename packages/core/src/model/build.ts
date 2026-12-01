// TripEvaluation builder: parsed trip + road graph → TripEvaluation (CORE → RISK). Owner: CORE (S1).
// ТЗ §4.1–§4.3 (route, time, fuel, coverage, water), DEF-03/04/05/12/13/17, ADR-003 (routing), ADR-005 (unknowns).
//
// Documented choices for ambiguities listed in progress/S12-QA.md:
//  1. A stop at the day's start node only applies if the path revisits that node later the same day
//     (start_at is the departure time; DEF-17 adds dwell after an arrival). Otherwise: warning, not applied.
//  2. A sacred node that ends day N and starts day N+1 is one visit (day N).
//  3. An available fuel station at the trip start node → refuel to full at the start (ТЗ L72) + warning.
//  4. Arrival later than the supplied next_sunrise_at → the window simply does not contain it (input
//     windows are used as given; no extrapolation).
//  5. Re-entering one permit zone on a later day → one hit per (zone, day) of entry.

import type {
  CoreWarning, EdgeFlag, FuelStation, GeoJsonGeometry, LonLat, NodeId, PointType, Surface, TripDay,
  TripInput, WeatherOverride, WeatherValues,
} from '@remiel/contracts';
import { EDGE_FLAGS, FOUR_WD_VALUES, SURFACE_SPEED_KMH, TWO_WD_VALUES } from '@remiel/contracts';
import { driveNs, nano, ratio, SCALE_N, type Nano, type Nkm, type Ns, type Ratio } from '../num/index.ts';
import type { ParsedTrip } from '../parse/trip.ts';
import type { RoadGraph } from '../parse/graph.ts';
import { edgeProvenance } from '../parse/provenance.ts';
import { nightWindowsAround } from '../sun/index.ts';
import { instantAt, makeOrigin, offsetNs, parseIso } from '../time/index.ts';
import { graphRouter } from './graph-router.ts';
import { nightCheckApplies, regionalReference } from './night.ts';
import type { RouterPort } from './router.ts';
import {
  type CoverageGap, type DayEvaluation, type EdgeVisit, type FuelInterval, type InputIssue, type Instant, type K,
  type LegEvaluation, type NightWindowEval, type ParkingEvaluation, type PermitHit, type PointArrival,
  type ResolvedValue, type ResolvedWeather, type SacredVisit, type StopEvaluation, type TimeOrigin,
  type TripEvaluation, type Unknown, kall, known, mergeUnknown, unknown,
} from './types.ts';

export interface BuildOptions {
  router?: RouterPort;
}

const NS_PER_MS = 1_000_000;

function sumK(xs: readonly K<number>[]): K<number> {
  return kall(xs as K<number>[], (...v: number[]) => v.reduce((a, b) => a + b, 0));
}

// ─────────────── weather (DEF-12: edge → segment → day → trip) ───────────────

type WKey = 'temp_c' | 'gust_m_s' | 'rain_72h_mm';
const WKEYS: readonly WKey[] = ['temp_c', 'gust_m_s', 'rain_72h_mm'];

interface Layer { v: WeatherValues | undefined; source: ResolvedValue['source']; path: string }

function weatherLayers(trip: TripInput, dayIdx: number, legId: string, from: NodeId, to: NodeId, edgeId: string): Layer[] {
  const day = trip.days[dayIdx]!;
  const w = trip.weather;
  const wdIdx = w?.days?.findIndex((x) => x.day === day.day) ?? -1;
  const wd = wdIdx >= 0 ? w!.days![wdIdx] : undefined;
  const L: Layer[] = [];
  const add = (list: WeatherOverride[] | undefined, base: string) => {
    list?.forEach((o, i) => { if (o.edge === edgeId) L.push({ v: o, source: 'edge', path: `${base}[${i}]` }); });
  };
  const addSeg = (list: WeatherOverride[] | undefined, base: string) => {
    list?.forEach((o, i) => {
      if (o.edge === undefined && (o.segment === legId || (o.from === from && o.to === to))) L.push({ v: o, source: 'segment', path: `${base}[${i}]` });
    });
  };
  add(day.weather?.segments, `days[${dayIdx}].weather.segments`);
  add(wd?.segments, `weather.days[${wdIdx}].segments`);
  add(w?.segments, 'weather.segments');
  addSeg(day.weather?.segments, `days[${dayIdx}].weather.segments`);
  addSeg(wd?.segments, `weather.days[${wdIdx}].segments`);
  addSeg(w?.segments, 'weather.segments');
  if (day.weather) L.push({ v: day.weather, source: 'day', path: `days[${dayIdx}].weather` });
  if (wd) L.push({ v: wd, source: 'day', path: `weather.days[${wdIdx}]` });
  if (w) L.push({ v: w, source: 'trip', path: 'weather' });
  return L;
}

function resolveWeather(trip: TripInput, dayIdx: number, legId: string, from: NodeId, to: NodeId, edgeId: string): ResolvedWeather {
  const layers = weatherLayers(trip, dayIdx, legId, from, to, edgeId);
  const out = {} as Record<WKey, ResolvedValue>;
  for (const k of WKEYS) {
    const l = layers.find((x) => x.v && Object.hasOwn(x.v, k));
    if (!l) {
      const p = trip.weather ? `weather.${k}` : `weather.${k}`;
      out[k] = { value: unknown('missing', p), source: null, path: p };
      continue;
    }
    const raw = l.v![k];
    const path = `${l.path}.${k}`;
    const n = raw === null || raw === undefined ? null : nano(raw);
    out[k] = { value: n === null ? unknown(raw === null ? 'null' : 'invalid', path) : known(n), source: l.source, path };
  }
  return out;
}

// ─────────────── geometry helpers ───────────────

function ringContains(ring: readonly (readonly number[])[], p: LonLat): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!, yi = ring[i]![1]!, xj = ring[j]![0]!, yj = ring[j]![1]!;
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function polygonContains(g: GeoJsonGeometry, p: LonLat): boolean {
  const polys: unknown = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  for (const poly of polys as (readonly (readonly number[])[])[][]) {
    if (!poly.length || !ringContains(poly[0]!, p)) continue;
    if (poly.slice(1).some((h) => ringContains(h, p))) continue;
    return true;
  }
  return false;
}

// ─────────────── builder ───────────────

export function buildEvaluation(parsed: ParsedTrip, g: RoadGraph, opts: BuildOptions = {}): TripEvaluation {
  const router = opts.router ?? graphRouter;
  const trip = parsed.trip;
  const warnings: CoreWarning[] = [...parsed.warnings];
  const issues: InputIssue[] = [...parsed.issues];
  const w = (code: string, path: string, message: string) => warnings.push({ code, path, message });

  // origin = first day with a valid start_at (normally day 1)
  let origin: TimeOrigin | null = null;
  const starts = trip.days.map((d) => parseIso(d.start_at));
  const firstStart = starts.find((p) => p !== null) ?? null;
  if (firstStart) origin = makeOrigin(firstStart);
  starts.forEach((p, i) => {
    if (p?.assumed_offset) w('start_at_offset_assumed', `days[${i}].start_at`, 'no UTC offset; +05:00 assumed (ТЗ L139)');
  });
  const inst = (t: number): Instant => instantAt(origin!, t);

  // point info by node
  const typesByNode = new Map<NodeId, Set<PointType>>();
  const coordsByNode = new Map<NodeId, LonLat>();
  const addType = (n: NodeId, t: PointType | null | undefined) => {
    if (!t) return;
    if (!typesByNode.has(n)) typesByNode.set(n, new Set());
    typesByNode.get(n)!.add(t);
  };
  const allPoints = [...(trip.points ?? []), ...trip.days.flatMap((d) => d.points ?? [])];
  for (const p of allPoints) { addType(p.node, p.type); if (p.coordinates && !coordsByNode.has(p.node)) coordsByNode.set(p.node, p.coordinates); }
  const parkingsAll: { p: NonNullable<TripInput['parkings']>[number]; path: string; dayIdx: number | null }[] = [];
  (trip.parkings ?? []).forEach((p, i) => parkingsAll.push({ p, path: `parkings[${i}]`, dayIdx: null }));
  trip.days.forEach((d, di) => (d.parkings ?? []).forEach((p, i) => parkingsAll.push({ p, path: `days[${di}].parkings[${i}]`, dayIdx: di })));
  for (const { p } of parkingsAll) {
    if (!p.node) continue;
    if (p.kind === 'camp' || p.kind === 'overnight') addType(p.node, p.kind);
    if (p.coordinates && !coordsByNode.has(p.node)) coordsByNode.set(p.node, p.coordinates);
  }
  for (const [id, n] of g.nodes) if (n.type) addType(id, n.type);
  const coordOf = (n: NodeId): LonLat | null => g.nodes.get(n)?.coordinates ?? coordsByNode.get(n) ?? null;
  // A node without coordinates and without input night windows: sunset at a regional stand-in point (ТЗ §4.2).
  let regional: ReturnType<typeof regionalReference> | undefined;
  const regionalPoint = () => regional ??= regionalReference([...[...g.nodes.values()].map((n) => n.coordinates), ...coordsByNode.values()]);

  // input night windows by node (all days)
  const inputWindows = new Map<NodeId, { sunset: string; sunrise: string; path: string }[]>();
  trip.days.forEach((d, di) => (d.night_windows ?? []).forEach((nw, i) => {
    const list = inputWindows.get(nw.node) ?? [];
    if (!list.some((x) => x.sunset === nw.sunset_at && x.sunrise === nw.next_sunrise_at)) list.push({ sunset: nw.sunset_at, sunrise: nw.next_sunrise_at, path: `days[${di}].night_windows[${i}]` });
    inputWindows.set(nw.node, list);
  }));

  const stations = (trip.fuel_stations ?? []).filter((s) => s.available);
  const stationAt = new Map<NodeId, FuelStation>();
  for (const s of stations) if (!stationAt.has(s.node)) stationAt.set(s.node, s);

  // ── days, legs, edges, schedule ──
  let seq = 0;
  const days: DayEvaluation[] = [];
  const allVisits: EdgeVisit[] = [];
  let allEdgesKnown = true;
  const allUnknown: Unknown[] = [];

  trip.days.forEach((day: TripDay, di) => {
    const dayNo = day.day;
    const nodes = day.nodes;
    const start = starts[di];
    let cur: K<Ns> = start && origin ? known(offsetNs(origin, start)) : unknown(day.start_at === null ? 'missing' : 'invalid', `days[${di}].start_at`);
    const dayStart: K<Instant> = cur.known ? known(inst(cur.value)) : cur;
    if (di > 0) {
      const prev = trip.days[di - 1]!.nodes;
      if (prev.length && nodes.length && prev[prev.length - 1] !== nodes[0]) w('day_join_gap', `days[${di}].nodes[0]`, `day ${dayNo} starts at ${nodes[0]} but day ${trip.days[di - 1]!.day} ended at ${prev[prev.length - 1]} (DEF-03: not bridged)`);
    }
    // stops of this day
    const stopsIn = (day.stops ?? []).map((s, i) => ({ s, path: `days[${di}].stops[${i}]`, used: false }));
    const stopEvals: StopEvaluation[] = [];
    const visitedToday = new Set<NodeId>(nodes.length ? [nodes[0]!] : []);
    const dwellFor = (node: NodeId, pointIndex: number | null, afterSeq: number): K<Ns> => {
      // first arrival at `node` today: apply all stops at this node
      let total: K<Ns> = known(0);
      for (const st of stopsIn) {
        if (st.used || st.s.node !== node) continue;
        st.used = true;
        const dn = st.s.duration_min === null ? null : nano(st.s.duration_min);
        const d: K<Ns> = dn === null || dn < 0 ? unknown(st.s.duration_min === null ? 'null' : 'invalid', `${st.path}.duration_min`) : known(dn * 60);
        stopEvals.push({ node, day: dayNo, duration_ns: d, point_index: pointIndex, after_seq: afterSeq, applied: true, path: st.path });
        total = kall([total, d] as [K<number>, K<number>], (a, b) => a + b);
      }
      return total;
    };

    const legs: LegEvaluation[] = [];
    const arrivals: PointArrival[] = [];
    const dayVisits: EdgeVisit[] = [];
    const approach: number[] = [];
    let dayKnown = true;
    const dayUnknown: Unknown[] = [];

    const mkArrival = (j: number, legId: string | null, arrive: K<Instant>, depart: K<Instant>): PointArrival => {
      const node = nodes[j]!;
      const types = [...(typesByNode.get(node) ?? [])].sort();
      const iw = inputWindows.get(node) ?? [];
      let nw: K<readonly NightWindowEval[]>;
      let approximated = false;
      const coords = coordOf(node);
      if (iw.length) {
        if (!origin) nw = unknown('depends', `days[${di}].start_at`);
        else {
          const evs: NightWindowEval[] = [];
          const bad: Unknown[] = [];
          for (const x of iw) {
            const a = parseIso(x.sunset), b = parseIso(x.sunrise);
            if (!a || !b) { bad.push(unknown('invalid', `${x.path}.${!a ? 'sunset_at' : 'next_sunrise_at'}`)); continue; }
            evs.push({ node, sunset: inst(offsetNs(origin, a)), next_sunrise: inst(offsetNs(origin, b)), source: 'input' });
          }
          nw = bad.length && !evs.length ? mergeUnknown(...bad) : known(evs);
        }
      } else if (!coords && arrive.known && origin) {
        const ms = origin.epoch_ms + Math.floor(arrive.value.t / NS_PER_MS);
        nw = known(nightWindowsAround(regionalPoint().point, ms).map((x) => ({
          node, sunset: inst((x.sunset - origin!.epoch_ms) * NS_PER_MS), next_sunrise: inst((x.next_sunrise - origin!.epoch_ms) * NS_PER_MS), source: 'noaa_regional' as const,
        })));
        approximated = true;
      } else if (!coords) nw = arrive.known ? unknown('depends', `days[${di}].start_at`) : arrive;
      else if (!arrive.known || !origin) nw = arrive.known ? unknown('depends', `days[${di}].start_at`) : arrive;
      else {
        const ms = origin.epoch_ms + Math.floor(arrive.value.t / NS_PER_MS);
        nw = known(nightWindowsAround(coords, ms).map((x) => ({
          node, sunset: inst((x.sunset - origin!.epoch_ms) * NS_PER_MS), next_sunrise: inst((x.next_sunrise - origin!.epoch_ms) * NS_PER_MS), source: 'noaa' as const,
        })));
      }
      const point: PointArrival = {
        node, day: dayNo, day_index: di, index: j, leg_id: legId, arrive, depart,
        is_day_start: j === 0, is_day_end: j === nodes.length - 1, is_trip_end: di === trip.days.length - 1 && j === nodes.length - 1,
        types, has_input_night_window: iw.length > 0, night_windows: nw, coordinates: coords,
      };
      if (approximated && nightCheckApplies(point)) {
        const { point: [lon, lat], basis } = regionalPoint();
        w('night_window_regional', `days[${di}].nodes[${j}]`, `node ${node} has neither coordinates nor night_windows: sunset and sunrise computed by NOAA at ${basis === 'graph_centroid' ? 'the mean of the graph node coordinates' : 'the centre of the Mangystau region'} (${lon.toFixed(3)}, ${lat.toFixed(3)}); give night_windows or node coordinates for exact times (ТЗ §4.2)`);
      }
      return point;
    };

    if (nodes.length) {
      if (stopsIn.some((x) => x.s.node === nodes[0])) w('stop_at_day_start', `days[${di}].stops`, `stop at the day's start node ${nodes[0]} applies only if the path returns there (start_at = departure)`);
      arrivals.push(mkArrival(0, null, dayStart, dayStart));
    }
    for (let j = 0; j + 1 < nodes.length; j++) {
      const from = nodes[j]!, to = nodes[j + 1]!;
      const legId = `${from}-${to}`;
      const depart: K<Instant> = cur.known ? known(inst(cur.value)) : cur;
      const r = router.lexShortest(g, from, to, approach);
      if (!r.ok) {
        const bad = r.reason === 'unknown_node' ? (r.node === from ? j : j + 1) : j + 1;
        const path = `days[${di}].nodes[${bad}]`;
        const u = unknown(r.reason, path);
        issues.push({ path, kind: 'invalid', message: r.reason === 'unknown_node' ? `node ${r.node} not in graph` : `no directed path ${from} → ${to} (ADR-003)` });
        w(r.reason === 'unknown_node' ? 'node_not_in_graph' : 'route_unreachable', path, r.reason === 'unknown_node' ? `node ${r.node} not in graph` : `no directed path ${from} → ${to}`);
        legs.push({ id: legId, day: dayNo, day_index: di, index: j, from, to, edges: u, distance_nkm: u, drive_ns: u, depart, arrive: u });
        dayKnown = false; dayUnknown.push(u);
        cur = u;
        visitedToday.add(to);
        arrivals.push(mkArrival(j + 1, legId, u, u));
        approach.length = 0;
        continue;
      }
      for (const edge of r.edges) approach.push(edge);
      const visits: EdgeVisit[] = [];
      for (const ei of r.edges) {
        const e = g.edges[ei]!;
        const len = g.lenNkm[ei]!;
        const lenK: K<Nkm> = known(len);
        const surf: K<Surface> = e.surface ? known(e.surface) : unknown('missing', `graph.edge[${e.id}].surface`);
        const drive: K<Ns> = surf.known ? known(driveNs(len, surf.value)) : surf;
        const enter: K<Instant> = cur.known ? known(inst(cur.value)) : cur;
        cur = kall([cur, drive] as [K<number>, K<number>], (a, b) => a + b);
        const exit: K<Instant> = cur.known ? known(inst(cur.value)) : cur;
        const flags = {} as Record<EdgeFlag, K<boolean>>;
        for (const f of EDGE_FLAGS) flags[f] = known(e[f]);
        const provenance = edgeProvenance(g, e);
        const v: EdgeVisit = {
          seq: seq++, edge_id: e.id, from: e.from, to: e.to, day: dayNo, day_index: di, leg_id: legId, leg_index: j,
          length_nkm: lenK, surface: surf, speed_kmh: surf.known ? known(SURFACE_SPEED_KMH[surf.value]) : surf, drive_ns: drive,
          enter, exit, flags, offroad_any: known(e.offroad || e.surface === 'offroad'),
          weather: resolveWeather(trip, di, legId, from, to, e.id), edge: e,
          ...(provenance && { provenance }),
        };
        visits.push(v);
        // first arrival at an intermediate node → dwell
        if (e.to !== to && !visitedToday.has(e.to)) {
          visitedToday.add(e.to);
          const dw = dwellFor(e.to, null, v.seq);
          cur = kall([cur, dw] as [K<number>, K<number>], (a, b) => a + b);
        }
      }
      const arrive: K<Instant> = cur.known ? known(inst(cur.value)) : cur;
      let dw: K<Ns> = known(0);
      if (!visitedToday.has(to)) { visitedToday.add(to); dw = dwellFor(to, j + 1, visits.length ? visits[visits.length - 1]!.seq : seq - 1); }
      cur = kall([cur, dw] as [K<number>, K<number>], (a, b) => a + b);
      const departTo: K<Instant> = cur.known ? known(inst(cur.value)) : cur;
      const dist = sumK(visits.map((x) => x.length_nkm));
      const drv = sumK(visits.map((x) => x.drive_ns));
      legs.push({ id: legId, day: dayNo, day_index: di, index: j, from, to, edges: known(visits), distance_nkm: dist, drive_ns: drv, depart, arrive });
      arrivals.push(mkArrival(j + 1, legId, arrive, departTo));
      dayVisits.push(...visits);
    }
    for (const st of stopsIn) {
      if (st.used) continue;
      const dn = st.s.duration_min === null ? null : nano(st.s.duration_min);
      stopEvals.push({ node: st.s.node, day: dayNo, duration_ns: dn === null ? unknown('invalid', `${st.path}.duration_min`) : known(dn * 60), point_index: null, after_seq: null, applied: false, path: st.path });
      if (st.s.node !== nodes[0]) w('stop_not_on_path', st.path, `stop at ${st.s.node} is not on day ${dayNo}'s path; ignored for timing (DEF-17)`);
    }
    const dayEdges: K<readonly EdgeVisit[]> = dayKnown ? known(dayVisits) : mergeUnknown(...dayUnknown);
    days.push({
      day: dayNo, index: di, nodes, start: dayStart, legs, arrivals, stops: stopEvals,
      distance_nkm: sumK(legs.map((l) => l.distance_nkm)), drive_ns: sumK(legs.map((l) => l.drive_ns)), edges: dayEdges,
    });
    allVisits.push(...dayVisits);
    if (!dayKnown) { allEdgesKnown = false; allUnknown.push(...dayUnknown); }
  });

  const edgesK: K<readonly EdgeVisit[]> = allEdgesKnown ? known(allVisits) : mergeUnknown(...allUnknown);

  // ── fuel (ТЗ §4.3 L72) ──
  const v = trip.vehicle;
  const fullN = v?.full_range_km == null ? null : nano(v.full_range_km);
  const fracN = v?.fuel_fraction == null ? null : nano(v.fuel_fraction);
  const full: K<Nkm> = fullN === null ? unknown(v?.full_range_km === undefined || !v ? 'missing' : v.full_range_km === null ? 'null' : 'invalid', 'vehicle.full_range_km') : known(fullN);
  const frac: K<Nano> = fracN === null ? unknown(!v ? 'missing' : v.fuel_fraction === null ? 'null' : 'invalid', 'vehicle.fuel_fraction') : known(fracN);
  const startRange: K<Ratio> = kall([full, frac] as [K<number>, K<number>], (a, b) => ratio(BigInt(a) * BigInt(b), SCALE_N));
  const fullR: K<Ratio> = full.known ? known(ratio(full.value)) : full;
  const stationsOnPath: { node: NodeId; seq_before: number; station: FuelStation }[] = [];
  let intervals: K<readonly FuelInterval[]>;
  if (!edgesK.known) intervals = edgesK;
  else {
    const list: FuelInterval[] = [];
    const ev = edgesK.value;
    const firstNode = trip.days[0]?.nodes[0];
    let reason: FuelInterval['start_reason'] = 'trip_start';
    if (firstNode !== undefined && stationAt.has(firstNode)) {
      reason = 'refuel';
      stationsOnPath.push({ node: firstNode, seq_before: 0, station: stationAt.get(firstNode)! });
      w('fuel_station_at_start', 'fuel_stations', `available station at start node ${firstNode}: full tank at start (ТЗ L72)`);
    }
    let a = 0;
    const close = (b: number, endReason: FuelInterval['end_reason']) => {
      if (b < a) return;
      const seg = ev.slice(a, b + 1);
      const startNode = seg[0]!.from;
      list.push({
        id: `${startNode}-${seg[seg.length - 1]!.to}`, index: list.length, start_node: startNode, end_node: seg[seg.length - 1]!.to,
        start_day: seg[0]!.day, end_day: seg[seg.length - 1]!.day, first_seq: seg[0]!.seq, last_seq: seg[seg.length - 1]!.seq,
        edge_ids: seg.map((x) => x.edge_id), length_nkm: sumK(seg.map((x) => x.length_nkm)),
        start_range_nkm: reason === 'refuel' ? fullR : startRange, start_reason: reason, end_reason: endReason,
      });
    };
    for (let i = 0; i < ev.length; i++) {
      const st = stationAt.get(ev[i]!.to);
      if (st && i < ev.length - 1) {
        stationsOnPath.push({ node: ev[i]!.to, seq_before: ev[i]!.seq + 1, station: st });
        close(i, 'station');
        a = i + 1; reason = 'refuel';
      }
    }
    close(ev.length - 1, 'finish');
    intervals = known(list);
  }

  // ── coverage gaps (ТЗ L73, R-CV-01) ──
  let gaps: K<readonly CoverageGap[]>;
  if (!edgesK.known) {
    // partial: still report gaps over known legs would be misleading for continuity → unknown
    gaps = edgesK;
  } else {
    const list: CoverageGap[] = [];
    let run: EdgeVisit[] = [];
    const flush = () => {
      if (!run.length) return;
      list.push({
        id: `${run[0]!.from}-${run[run.length - 1]!.to}`, index: list.length, start_node: run[0]!.from, end_node: run[run.length - 1]!.to,
        start_day: run[0]!.day, end_day: run[run.length - 1]!.day, first_seq: run[0]!.seq, last_seq: run[run.length - 1]!.seq,
        edge_ids: run.map((x) => x.edge_id), length_nkm: sumK(run.map((x) => x.length_nkm)), drive_ns: sumK(run.map((x) => x.drive_ns)),
      });
      run = [];
    };
    for (const e of edgesK.value) {
      if (e.edge.no_coverage) {
        if (run.length && run[run.length - 1]!.to !== e.from) flush();
        run.push(e);
      } else flush();
    }
    flush();
    gaps = known(list);
  }

  // ── people, water, vehicle ──
  const people: K<number> = trip.people === null ? unknown('missing', 'people') : known(trip.people);
  const waterN = trip.water_l === null ? null : nano(trip.water_l);
  const water: K<Nano> = waterN === null ? unknown('missing', 'water_l') : known(waterN);
  const nDays = trip.days.length;
  const ppd: K<Ratio> = nDays === 0
    ? unknown('missing', 'days')
    : kall([water, people] as [K<number>, K<number>], (wl, p) => ratio(BigInt(wl), SCALE_N * BigInt(p) * BigInt(nDays)));
  const driveRaw = v?.drive ?? null;
  const dl = driveRaw?.trim().toLowerCase() ?? null;
  const fourWd: K<boolean> = dl === null ? unknown(!v ? 'missing' : 'null', 'vehicle.drive')
    : FOUR_WD_VALUES.includes(dl) ? known(true) : TWO_WD_VALUES.includes(dl) ? known(false) : unknown('invalid', 'vehicle.drive');
  const vehicles: K<number> = trip.vehicles === null ? unknown('missing', 'vehicles') : known(trip.vehicles);

  // ── visits of nodes (mandatory points + intermediate nodes), first per (node, day) ──
  const nodeVisits: { node: NodeId; day: number; point_index: number | null; first_seq: number | null }[] = [];
  {
    const seen = new Set<string>();
    let prevEnd: NodeId | null = null;
    for (const d of days) {
      const push = (node: NodeId, pi: number | null, fs: number | null) => {
        const k = `${node}\u0000${d.day}`;
        if (seen.has(k)) return;
        seen.add(k);
        nodeVisits.push({ node, day: d.day, point_index: pi, first_seq: fs });
      };
      d.nodes.forEach((n, j) => {
        if (j === 0) { if (n !== prevEnd) push(n, 0, null); return; }
        const leg = d.legs[j - 1];
        if (leg?.edges.known) for (const e of leg.edges.value) { if (e.to !== n) push(e.to, null, e.seq); }
        const last = leg?.edges.known && leg.edges.value.length ? leg.edges.value[leg.edges.value.length - 1]!.seq : null;
        push(n, j, last);
      });
      prevEnd = d.nodes.length ? d.nodes[d.nodes.length - 1]! : prevEnd;
    }
  }

  const sacred_visits: SacredVisit[] = [];
  for (const sp of trip.sacred_points ?? []) {
    for (const nv of nodeVisits) if (nv.node === sp.node) {
      sacred_visits.push({ node: sp.node, place_id: sp.place_id ?? g.nodes.get(sp.node)?.place_id ?? null, name: sp.name ?? g.nodes.get(sp.node)?.name ?? null, day: nv.day, point_index: nv.point_index, first_seq: nv.first_seq, sacred: sp });
    }
  }
  sacred_visits.sort((a, b) => (a.first_seq ?? -1) - (b.first_seq ?? -1) || a.day - b.day);

  // ── permit zones (ТЗ L99) ──
  const permit_hits: PermitHit[] = [];
  {
    const hitKey = new Set<string>();
    const inZoneEdges = new Set<number>();
    const addHit = (h: PermitHit) => { const k = `${h.zone_id}\u0000${h.day}`; if (hitKey.has(k)) return; hitKey.add(k); permit_hits.push(h); };
    for (const z of trip.permit_zones ?? []) {
      const zEdges = new Set(z.edges ?? []);
      const zNodes = new Set(z.nodes ?? []);
      const zSegs = new Set(z.segments ?? []);
      for (const e of allVisits) {
        let via: PermitHit['via'] | null = null;
        if (zEdges.has(e.edge_id)) via = 'edge';
        else if (zSegs.has(e.leg_id)) via = 'segment';
        else if (zNodes.has(e.to) || (e.seq === 0 && zNodes.has(e.from))) via = 'node';
        else if (z.polygon) {
          const pts: LonLat[] = e.edge.geometry ?? [coordOf(e.from), coordOf(e.to)].filter((x): x is LonLat => x !== null);
          if (pts.some((p) => polygonContains(z.polygon!, p))) via = 'polygon';
        }
        if (via) { inZoneEdges.add(e.seq); addHit({ zone_id: z.id, zone: z, via, day: e.day, edge_id: e.edge_id, node: null, seq: e.seq }); }
      }
      for (const nv of nodeVisits) if (zNodes.has(nv.node) && nv.first_seq === null) addHit({ zone_id: z.id, zone: z, via: 'node', day: nv.day, edge_id: null, node: nv.node, seq: null });
    }
    for (const e of allVisits) if (e.edge.restricted && !inZoneEdges.has(e.seq)) addHit({ zone_id: e.edge_id, zone: null, via: 'restricted_flag', day: e.day, edge_id: e.edge_id, node: null, seq: e.seq });
    permit_hits.sort((a, b) => (a.seq ?? -1) - (b.seq ?? -1) || a.day - b.day || (a.zone_id < b.zone_id ? -1 : a.zone_id > b.zone_id ? 1 : 0));
  }

  // ── parkings (cliff_camp) ──
  const parkings: ParkingEvaluation[] = parkingsAll.map(({ p, path, dayIdx }) => {
    const node = p.node ?? null;
    let day: K<number>;
    if (p.day !== undefined) day = known(p.day);
    else if (dayIdx !== null) day = known(trip.days[dayIdx]!.day);
    else {
      const nv = node === null ? undefined : nodeVisits.find((x) => x.node === node);
      day = nv ? known(nv.day) : unknown('missing', `${path}.day`);
    }
    let cliff: K<Nano>;
    let src: ParkingEvaluation['cliff_source'] = null;
    if (p.cliff_distance_m === undefined) cliff = unknown('no_layer', `${path}.cliff_distance_m`);
    else {
      const n = p.cliff_distance_m === null ? null : nano(p.cliff_distance_m);
      cliff = n === null ? unknown(p.cliff_distance_m === null ? 'null' : 'invalid', `${path}.cliff_distance_m`) : known(n);
      src = n === null ? null : 'input';
    }
    return { id: p.id, parking: p, node, day, cliff_distance_m: cliff, cliff_source: src, path };
  });

  for (const s of trip.fuel_stations ?? []) if (!g.nodes.has(s.node)) w('fuel_station_not_in_graph', 'fuel_stations', `station node ${s.node} not in graph`);
  for (const [i, x] of (trip.fuel_stations ?? []).entries()) if (x.available && !stationsOnPath.some((y) => y.node === x.node)) w('fuel_station_off_path', `fuel_stations[${i}]`, `station ${x.node} is not on the chosen path; not used`);

  return {
    trip_id: trip.trip_id,
    input: trip,
    origin,
    days,
    edges: edgesK,
    distance_nkm: sumK(days.map((d) => d.distance_nkm)),
    drive_ns: sumK(days.map((d) => d.drive_ns)),
    fuel: { full_range_nkm: full, fuel_fraction: frac, start_range_nkm: startRange, stations_on_path: stationsOnPath, intervals },
    coverage_gaps: gaps,
    water: { water_l: water, people, days: nDays, per_person_day_l: ppd },
    vehicle: { drive_raw: driveRaw, four_wd: fourWd, vehicles },
    people,
    parkings,
    sacred_visits,
    permit_hits,
    issues,
    defaulted: [...parsed.defaulted],
    warnings,
  };
}


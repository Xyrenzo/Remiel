// @remiel/core/calc — owner: CORE (S1). Calc records `calc:<trip>#<part>` (DEF-15, ТЗ L135 «ссылка должна
// открываться в приложении»). Values are display-rounded (km 0.1, min 1, ТЗ L75); exact fixed-point values are in
// `exact` as decimal strings. Written to the `<out>.calc.jsonl` sidecar by the CLI, read by AI (ask) and the UI.

import type { CalcRecord, JsonValue, Lang } from '@remiel/contracts';
import { CALC_KEY_ORDER, calcCitation } from '@remiel/contracts';
import { kmRounded1, minutesRounded, ratioRounded, type Ratio } from '../num/index.ts';
import type { Instant, K, TripEvaluation } from '../model/types.ts';

const km = (k: K<number>): JsonValue => (k.known ? kmRounded1(k.value) : null);
const min = (k: K<number>): JsonValue => (k.known ? minutesRounded(k.value) : null);
const iso = (k: K<Instant>): JsonValue => (k.known ? k.value.iso : null);
const ex = (k: K<number>): JsonValue => (k.known ? String(k.value) : null);
const exR = (k: K<Ratio>): JsonValue => (k.known ? `${k.value.num}/${k.value.den}` : null);
const kmR = (k: K<Ratio>): JsonValue => (k.known ? ratioRounded({ num: k.value.num, den: k.value.den * 1_000_000_000n }, 1) : null);
const missing = (k: K<unknown>): string[] => (k.known ? [] : [...k.missing]);

function rec(owner: string, part: string, title: Record<Lang, string>, values: Record<string, JsonValue>,
  exact?: Record<string, JsonValue>, inputs?: Record<string, JsonValue>, method?: string): CalcRecord {
  const r: CalcRecord = { ref: calcCitation(owner, part), owner_id: owner, part, title, values };
  if (exact) r.exact = exact;
  if (inputs) r.inputs = inputs;
  if (method) r.method = method;
  return r;
}

/** Calc records for one trip evaluation, in a fixed order: route, fuel, coverage, water, sun. */
export function tripCalcRecords(ev: TripEvaluation): CalcRecord[] {
  const id = ev.trip_id;
  const out: CalcRecord[] = [];
  out.push(rec(id, 'route', { ru: 'Маршрут и расписание', kk: 'Маршрут және кесте', en: 'Route and schedule' }, {
    distance_km: km(ev.distance_nkm),
    drive_min: min(ev.drive_ns),
    days: ev.days.map((d) => ({
      day: d.day,
      start_at: iso(d.start),
      distance_km: km(d.distance_nkm),
      drive_min: min(d.drive_ns),
      legs: d.legs.map((l) => ({
        id: l.id, from: l.from, to: l.to, distance_km: km(l.distance_nkm), drive_min: min(l.drive_ns),
        depart_at: iso(l.depart), arrive_at: iso(l.arrive),
        edges: l.edges.known ? l.edges.value.map((e) => e.edge_id) : null,
      })),
      arrivals: d.arrivals.map((a) => ({ node: a.node, index: a.index, arrive_at: iso(a.arrive), depart_at: iso(a.depart) })),
      stops: d.stops.map((s) => ({ node: s.node, duration_min: min(s.duration_ns), applied: s.applied })),
    })),
    missing: [...new Set([...missing(ev.distance_nkm), ...missing(ev.drive_ns)])].sort(),
  }, {
    distance_nkm: ex(ev.distance_nkm), drive_ns: ex(ev.drive_ns),
    days: ev.days.map((d) => ({ day: d.day, distance_nkm: ex(d.distance_nkm), drive_ns: ex(d.drive_ns) })),
  }, { graph: 'graph', start_at: 'days[].start_at', stops: 'days[].stops' },
  'lexicographic shortest path by exact length (ADR-003); drive = Σ 60·len/speed(surface) (ТЗ L69); arrivals include stops (DEF-17)'));

  const f = ev.fuel;
  out.push(rec(id, 'fuel', { ru: 'Топливные интервалы', kk: 'Жанармай аралықтары', en: 'Fuel intervals' }, {
    full_range_km: km(f.full_range_nkm),
    start_range_km: kmR(f.start_range_nkm),
    stations_on_path: f.stations_on_path.map((s) => s.node),
    intervals: f.intervals.known ? f.intervals.value.map((i) => ({
      id: i.id, start_node: i.start_node, end_node: i.end_node, end_day: i.end_day, distance_km: km(i.length_nkm),
      start_range_km: kmR(i.start_range_nkm),
      start_reason: i.start_reason, end_reason: i.end_reason,
    })) : null,
    approximation_note: 'competition approximation: range = full_range_km × fuel_fraction; full tank at each available station (ТЗ L72)',
  }, {
    intervals: f.intervals.known ? f.intervals.value.map((i) => ({ id: i.id, length_nkm: ex(i.length_nkm), start_range_nkm: exR(i.start_range_nkm) })) : null,
  }, { full_range_km: 'vehicle.full_range_km', fuel_fraction: 'vehicle.fuel_fraction', fuel_stations: 'fuel_stations' }, 'ТЗ §4.3 L72'));

  out.push(rec(id, 'coverage', { ru: 'Участки без связи', kk: 'Байланыссыз учаскелер', en: 'No-coverage stretches' }, {
    gaps: ev.coverage_gaps.known ? ev.coverage_gaps.value.map((g) => ({
      id: g.id, end_day: g.end_day, distance_km: km(g.length_nkm), drive_min: min(g.drive_ns), edges: [...g.edge_ids],
    })) : null,
  }, {
    gaps: ev.coverage_gaps.known ? ev.coverage_gaps.value.map((g) => ({ id: g.id, length_nkm: ex(g.length_nkm), drive_ns: ex(g.drive_ns) })) : null,
  }, { no_coverage: 'graph edge flag no_coverage' }, 'consecutive no_coverage edges summed across points and days (ТЗ L73)'));

  const w = ev.water;
  out.push(rec(id, 'water', { ru: 'Вода на человека в сутки', kk: 'Бір адамға тәулігіне су', en: 'Water per person per day' }, {
    water_l: w.water_l.known ? w.water_l.value / 1e9 : null,
    people: w.people.known ? w.people.value : null,
    days: w.days,
    per_person_day_l: w.per_person_day_l.known ? ratioRounded(w.per_person_day_l.value, 2) : null,
  }, { per_person_day_l: exR(w.per_person_day_l) }, { water_l: 'water_l', people: 'people', days: 'len(days)' }, 'water_l / people / len(days) (ТЗ L73)'));

  out.push(rec(id, 'sun', { ru: 'Закат и восход в точках прибытия', kk: 'Келу нүктелеріндегі күн бату мен шығу', en: 'Sunset and sunrise at arrival points' }, {
    arrivals: ev.days.flatMap((d) => d.arrivals.filter((a) => !a.is_day_start).map((a) => ({
      node: a.node, day: a.day, arrive_at: iso(a.arrive),
      windows: a.night_windows.known ? a.night_windows.value.map((nw) => ({ sunset_at: nw.sunset.iso, next_sunrise_at: nw.next_sunrise.iso, source: nw.source })) : null,
    }))),
  }, undefined, { night_windows: 'days[].night_windows', coordinates: 'graph node coordinates' },
  'input night_windows if given (ТЗ L69), else NOAA sunrise/sunset (−0.833°, UTC+5, DEF-05)'));
  return out;
}

/** Serialize a calc record with the contract key order. */
export function orderCalc(r: CalcRecord): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k of CALC_KEY_ORDER) if (r[k] !== undefined) o[k] = r[k];
  return o;
}

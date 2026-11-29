// Test fixtures: hand-built TripEvaluation values in CORE's model shape, so that each rule can be driven to
// its exact boundary. The trip input behind them comes from CORE's real parser.

import type { EdgeFlag, Surface, TripInput } from '@remiel/contracts';
import { known, unknown } from '../model/index.ts';
import type {
  CoverageGap, DayEvaluation, EdgeVisit, FuelInterval, K, ParkingEvaluation, PermitHit, PointArrival,
  ResolvedValue, SacredVisit, TripEvaluation,
} from '../model/index.ts';
import { driveNs, nano, NS_PER_MIN, ratio, SCALE, SCALE_N } from '../num/index.ts';
import { parseTrip } from '../parse/trip.ts';
import { instantAt, makeOrigin, parseIso } from '../time/index.ts';

export const NKM = SCALE;
export const MINUTE = NS_PER_MIN;
export const origin = makeOrigin(parseIso('2026-11-28T14:00:00+05:00')!);
export const at = (ns: number) => instantAt(origin, ns);
/** 17:00 on day 1 and 08:00 the next morning, relative to the 14:00 start. */
export const sunset = 180 * MINUTE;
export const sunrise = 1080 * MINUTE;

/** The trip of ТЗ §5.1, verbatim. */
export function t001Raw(): Record<string, unknown> {
  return {
    trip_id: 'T-001',
    days: [{
      day: 1, nodes: ['A', 'C'], start_at: '2026-11-28T14:00:00+05:00', stops: [],
      night_windows: [{ node: 'C', sunset_at: '2026-11-28T17:00:00+05:00',
        next_sunrise_at: '2026-11-29T08:00:00+05:00' }],
    }],
    vehicle: { drive: '4WD', full_range_km: 200, fuel_fraction: 0.5 },
    vehicles: 1, people: 2, water_l: 12,
    weather: { temp_c: 18, gust_m_s: 3, rain_72h_mm: 0 },
  };
}

export interface WeatherSpec { temp_c?: number | null; gust_m_s?: number | null; rain_72h_mm?: number | null }
export const weather = { temp_c: 18, gust_m_s: 3, rain_72h_mm: 0 };

export interface EdgeSpec {
  id?: string;
  leg?: string;
  day?: number;
  km?: number;
  surface?: Surface;
  flags?: Partial<Record<EdgeFlag, boolean>>;
  weather?: WeatherSpec;
  temperatureSource?: ResolvedValue['source'];
}

function decimal(value: number | null | undefined, path: string): K<number> {
  const parsed = value == null ? null : nano(value);
  return parsed === null ? unknown('missing', path) : known(parsed);
}

export function edge(spec: EdgeSpec = {}): EdgeVisit {
  const { id = 'S', leg = 'A-C', day = 1, km = 1, surface = 'asphalt' } = spec;
  const flags = {
    offroad: false, requires_4wd: false, no_coverage: false, sor: false, open_terrain: false, restricted: false,
    ...spec.flags,
  };
  const values = spec.weather ?? weather;
  const resolved = (key: keyof WeatherSpec, source: ResolvedValue['source'] = 'trip'): ResolvedValue => ({
    value: decimal(values[key], `weather.${key}`), source, path: `weather.${key}`,
  });
  const [from = 'A', to = 'C'] = leg.split('-');
  return {
    seq: 0, edge_id: id, from, to, day, day_index: day - 1, leg_id: leg, leg_index: 0,
    length_nkm: known(km * NKM), surface: known(surface), speed_kmh: known(60),
    drive_ns: known(driveNs(km * NKM, surface)), enter: known(at(0)), exit: known(at(0)),
    flags: Object.fromEntries(Object.entries(flags).map(([key, value]) => [key, known(value)])) as EdgeVisit['flags'],
    offroad_any: known(flags.offroad || surface === 'offroad'),
    weather: {
      temp_c: resolved('temp_c', spec.temperatureSource ?? 'trip'),
      gust_m_s: resolved('gust_m_s'),
      rain_72h_mm: resolved('rain_72h_mm'),
    },
    edge: { id, from, to, length_km: String(km), surface, ...flags, defaulted_flags: [], geometry: null, extra: {} },
  };
}

export interface ArrivalSpec {
  node?: string;
  day?: number;
  /** ns after the origin; null = unknown arrival. */
  at: number | null;
  /** Default: the 17:00 → 08:00 window. null = no window available. */
  window?: { sunset: number; sunrise: number } | null;
}

function arrival(spec: ArrivalSpec): PointArrival {
  const { node = 'C', day = 1, window = { sunset, sunrise } } = spec;
  return {
    node, day, day_index: day - 1, index: 1, leg_id: 'A-C',
    arrive: spec.at === null ? unknown('depends', 'days[0].start_at') : known(at(spec.at)),
    depart: spec.at === null ? unknown('depends', 'days[0].start_at') : known(at(spec.at)),
    is_day_start: false, is_day_end: true, is_trip_end: true, types: ['settlement'],
    has_input_night_window: window !== null,
    night_windows: window === null ? unknown('no_coordinates', `nodes.${node}.coordinates`) : known([
      { node, sunset: at(window.sunset), next_sunrise: at(window.sunrise), source: 'input' },
    ]),
    coordinates: null,
  };
}

export interface IntervalSpec { id?: string; day?: number; nkm: number | null; atStart?: boolean }
export interface GapSpec { id?: string; day?: number; nkm: number | null; ns: number | null }

export interface TripSpec {
  edges?: EdgeVisit[];
  arrivals?: ArrivalSpec[];
  /** Drive time per day in ns. Default: one day without driving. */
  driveNs?: (number | null)[];
  fullRangeKm?: number | null;
  fuelFraction?: number | null;
  intervals?: IntervalSpec[];
  gaps?: GapSpec[];
  waterL?: number | null;
  people?: number | null;
  days?: number;
  vehicles?: number | null;
  drive?: string | null;
  /** cliff distance in metres per parking; null = unknown. */
  camps?: { id?: string; day?: number; m: number | null }[];
  permits?: { zone?: string; day?: number }[];
  sacred?: { node?: string; place?: string | null; day?: number }[];
  issues?: string[];
}

const unknownRatio = unknown('missing', 'vehicle.fuel_fraction');
const maybe = (value: number | null, path: string): K<number> =>
  value === null ? unknown('missing', path) : known(value);

export function trip(spec: TripSpec = {}): TripEvaluation {
  const fullRangeKm = spec.fullRangeKm === undefined ? 200 : spec.fullRangeKm;
  const fraction = spec.fuelFraction === undefined ? 0.5 : spec.fuelFraction;
  const waterL = spec.waterL === undefined ? 12 : spec.waterL;
  const people = spec.people === undefined ? 2 : spec.people;
  const vehicles = spec.vehicles === undefined ? 1 : spec.vehicles;
  const drive = spec.drive === undefined ? '4WD' : spec.drive;
  const dayCount = spec.days ?? 1;
  const full = decimal(fullRangeKm, 'vehicle.full_range_km');
  const share = decimal(fraction, 'vehicle.fuel_fraction');
  const startRange = full.known && share.known
    ? known(ratio(BigInt(full.value) * BigInt(share.value), SCALE_N)) : unknownRatio;
  const edges = (spec.edges ?? []).map((visit, seq) => ({ ...visit, seq }));
  const arrivals = (spec.arrivals ?? []).map(arrival);

  const parsed = parseTrip(t001Raw(), 'T-001');
  const input: TripInput = parsed.trip;
  input.vehicle = {
    drive, full_range_km: fullRangeKm === null ? null : String(fullRangeKm),
    fuel_fraction: fraction === null ? null : String(fraction),
  };
  input.water_l = waterL === null ? null : String(waterL);
  input.people = people;
  input.vehicles = vehicles;

  const driveByDay = spec.driveNs ?? [0];
  const days: DayEvaluation[] = driveByDay.map((value, index) => ({
    day: index + 1, index, nodes: ['A', 'C'], start: known(at(index * 1440 * MINUTE)), legs: [],
    arrivals: arrivals.filter(point => point.day === index + 1), stops: [], distance_nkm: known(0),
    drive_ns: maybe(value, `days[${index}].nodes`), edges: known(edges.filter(visit => visit.day === index + 1)),
  }));
  for (const point of arrivals) {
    if (!days.some(day => day.day === point.day)) {
      days.push({
        day: point.day, index: point.day - 1, nodes: [point.node], start: known(at(0)), legs: [],
        arrivals: arrivals.filter(other => other.day === point.day), stops: [], distance_nkm: known(0),
        drive_ns: known(0), edges: known([]),
      });
    }
  }

  const intervals: FuelInterval[] = (spec.intervals ?? []).map((interval, index) => ({
    id: interval.id ?? 'A-C', index, start_node: 'A', end_node: 'C',
    start_day: interval.day ?? 1, end_day: interval.day ?? 1, first_seq: 0, last_seq: 0, edge_ids: [],
    length_nkm: maybe(interval.nkm, 'graph.edge[S].length_km'),
    start_range_nkm: (interval.atStart ?? true) ? startRange
      : full.known ? known(ratio(full.value)) : unknownRatio,
    start_reason: (interval.atStart ?? true) ? 'trip_start' : 'refuel', end_reason: 'finish',
  }));
  const gaps: CoverageGap[] = (spec.gaps ?? []).map((gap, index) => ({
    id: gap.id ?? 'A-C', index, start_node: 'A', end_node: 'C',
    start_day: gap.day ?? 1, end_day: gap.day ?? 1, first_seq: 0, last_seq: 0, edge_ids: [],
    length_nkm: maybe(gap.nkm, 'graph.edge[S].length_km'), drive_ns: maybe(gap.ns, 'graph.edge[S].surface'),
  }));

  const parkings: ParkingEvaluation[] = (spec.camps ?? []).map(camp => {
    const id = camp.id ?? 'camp';
    return {
      id, parking: { id }, node: null, day: known(camp.day ?? 1),
      cliff_distance_m: decimal(camp.m, 'parkings[0].cliff_distance_m'),
      cliff_source: camp.m === null ? null : 'input', path: 'parkings[0]',
    };
  });
  const permits: PermitHit[] = (spec.permits ?? []).map(permit => ({
    zone_id: permit.zone ?? 'zone', zone: null, via: 'edge', day: permit.day ?? 1,
    edge_id: null, node: null, seq: null,
  }));
  const sacred: SacredVisit[] = (spec.sacred ?? []).map(visit => ({
    node: visit.node ?? 'C', place_id: visit.place ?? null, name: null, day: visit.day ?? 1,
    point_index: 1, first_seq: null, sacred: { node: visit.node ?? 'C' },
  }));

  const waterNano = decimal(waterL, 'water_l');
  const wheels = drive === null ? null
    : ['4wd', 'awd', '4x4'].includes(drive.toLowerCase()) ? true
      : ['2wd', 'fwd', 'rwd'].includes(drive.toLowerCase()) ? false : null;
  return {
    trip_id: 'T-001', input, origin, days, edges: known(edges), distance_nkm: known(0), drive_ns: known(0),
    fuel: {
      full_range_nkm: full, fuel_fraction: share, start_range_nkm: startRange, stations_on_path: [],
      intervals: known(intervals),
    },
    coverage_gaps: known(gaps),
    water: {
      water_l: waterNano, people: maybe(people, 'people'), days: dayCount,
      per_person_day_l: waterNano.known && people !== null
        ? known(ratio(BigInt(waterNano.value), SCALE_N * BigInt(people) * BigInt(dayCount)))
        : unknown('depends', waterNano.known ? 'people' : 'water_l'),
    },
    vehicle: {
      drive_raw: drive, four_wd: wheels === null ? unknown('invalid', 'vehicle.drive') : known(wheels),
      vehicles: maybe(vehicles, 'vehicles'),
    },
    people: maybe(people, 'people'), parkings, sacred_visits: sacred, permit_hits: permits,
    issues: (spec.issues ?? []).map(path => ({ path, kind: 'missing', message: 'test' })),
    defaulted: parsed.defaulted, warnings: [],
  };
}

/** ТЗ §5.1: 60 km asphalt + 30 km dirt, 2 h from 14:00, sunset at 17:00, no stations. */
export function t001(fuelFraction = 0.5): TripEvaluation {
  const base = trip({
    fuelFraction,
    edges: [edge({ id: 'AB', km: 60 }), edge({ id: 'BC', km: 30, surface: 'dirt' })],
    intervals: [{ nkm: 90 * NKM }],
    driveNs: [120 * MINUTE],
    arrivals: [{ at: 120 * MINUTE }],
  });
  const [day] = base.days;
  const visits = day!.edges.known ? day!.edges.value : [];
  return {
    ...base,
    days: [{
      ...day!,
      legs: [{
        id: 'A-C', day: 1, day_index: 0, index: 0, from: 'A', to: 'C', edges: known(visits),
        distance_nkm: known(90 * NKM), drive_ns: known(120 * MINUTE), depart: known(at(0)),
        arrive: known(at(120 * MINUTE)),
      }],
    }],
  };
}

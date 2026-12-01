// @remiel/core/model — owner: CORE (S1).
// TripEvaluation: the internal interface CORE → RISK (and → AI for calc answers, → UI for display).
// CORE computes everything the 12 factors need; RISK only applies thresholds (num.THRESH), the level rule,
// dedup, mitigations and texts. Every input-derived quantity is three-valued: Known<T> | Unknown so RISK can
// compute TRUE / FALSE / UNKNOWN and list missing_fields (ADR-005).
//
// Units: see @remiel/core/num (Nkm nano-km, Ns nanoseconds, Nano value×1e9, Ratio exact bigint rational).
// Instants: `Instant.t` is ns relative to the trip origin (day 1 start_at); same base for arrivals and
// night windows, so `sunset.t < arrive.t < next_sunrise.t` is an exact integer comparison (ТЗ L69/L70).

import type {
  CoreWarning, EdgeFlag, EdgeId, FuelStation, GraphEdge, IsoDateTime, LonLat, NodeId, Parking,
  PermitZone, PointType, SacredPoint, Surface, TripInput,
} from '@remiel/contracts';
import type { Nano, Nkm, Ns, Ratio } from '../num/index.ts';

// ───────────────────────────── three-valued values ─────────────────────────────

export interface Known<T> { readonly known: true; readonly value: T }
export type UnknownReason =
  | 'missing'          // field absent
  | 'null'             // field is null
  | 'invalid'          // present but not parseable / out of domain
  | 'unknown_node'     // node not in graph
  | 'unreachable'      // no directed path between mandatory points
  | 'no_coordinates'   // astronomy needs coordinates, none available
  | 'no_layer'         // e.g. cliff distance needs the cliffs layer
  | 'depends';         // derived from another Unknown
export interface Unknown {
  readonly known: false;
  readonly reason: UnknownReason;
  /** Input paths that are missing/invalid, e.g. `vehicle.fuel_fraction`, `days[0].start_at`, `graph.edge[e7].surface`. */
  readonly missing: readonly string[];
}
export type K<T> = Known<T> | Unknown;

export function known<T>(value: T): Known<T> { return { known: true, value }; }
export function unknown(reason: UnknownReason, ...missing: string[]): Unknown {
  return { known: false, reason, missing: [...new Set(missing)].sort() };
}
/** Combine unknowns (for derived values): union of missing paths, reason `depends` if mixed. */
export function mergeUnknown(...us: Unknown[]): Unknown {
  const reasons = new Set(us.map((u) => u.reason));
  const missing = [...new Set(us.flatMap((u) => u.missing))].sort();
  return { known: false, reason: reasons.size === 1 ? us[0]!.reason : 'depends', missing };
}
/** Map a K value. */
export function kmap<T, U>(k: K<T>, f: (v: T) => U): K<U> { return k.known ? known(f(k.value)) : k; }
/** All known → f(values); otherwise merged Unknown. */
export function kall<T extends readonly unknown[], U>(ks: { [I in keyof T]: K<T[I]> }, f: (...vs: T) => U): K<U> {
  const unk = (ks as readonly K<unknown>[]).filter((k): k is Unknown => !k.known);
  if (unk.length) return mergeUnknown(...unk);
  return known(f(...((ks as readonly K<unknown>[]).map((k) => (k as Known<unknown>).value) as unknown as T)));
}

// ───────────────────────────── time ─────────────────────────────

export interface Instant {
  /** ns since the trip origin (day 1 start_at). May be negative. Exact. */
  readonly t: Ns;
  /** ISO string with the +05:00 offset (display; seconds kept). */
  readonly iso: IsoDateTime;
}
export interface TimeOrigin {
  /** Epoch milliseconds of day 1 start_at. */
  readonly epoch_ms: number;
  readonly iso: IsoDateTime;
}

export interface NightWindowEval {
  readonly node: NodeId;
  readonly sunset: Instant;
  readonly next_sunrise: Instant;
  /**
   * `input` = night_windows from the trip (ТЗ L69), `noaa` = computed by @remiel/core/sun at the node (DEF-05),
   * `noaa_regional` = the node has no coordinates: computed at a regional stand-in point (model/night.ts).
   */
  readonly source: 'input' | 'noaa' | 'noaa_regional';
}

// ───────────────────────────── route ─────────────────────────────

/** Weather value resolved by DEF-12 (edge → segment → day → trip) with the level it came from. */
export interface ResolvedValue {
  readonly value: K<Nano>;
  readonly source: 'edge' | 'segment' | 'day' | 'trip' | null;
  /** Input path where the value was read (or where it was expected). */
  readonly path: string;
}
export interface ResolvedWeather {
  readonly temp_c: ResolvedValue;
  readonly gust_m_s: ResolvedValue;
  readonly rain_72h_mm: ResolvedValue;
}

/** One traversal of a graph edge by the trip route. */
export interface EdgeVisit {
  /** 0-based position in the whole-trip edge sequence (across legs and days). */
  readonly seq: number;
  readonly edge_id: EdgeId;
  readonly from: NodeId;
  readonly to: NodeId;
  readonly day: number;
  readonly day_index: number;
  /** Leg (segment) this edge belongs to, `<from>-<to>` of the mandatory points (DEF-13). */
  readonly leg_id: string;
  readonly leg_index: number;
  readonly length_nkm: K<Nkm>;
  readonly surface: K<Surface>;
  readonly speed_kmh: K<number>;
  /** Exact drive time on this edge (ТЗ L69). */
  readonly drive_ns: K<Ns>;
  /** Time the edge is entered / left (includes stops before it). */
  readonly enter: K<Instant>;
  readonly exit: K<Instant>;
  /** ТЗ L145 flags (DEF-07: absent → false + warning, so normally Known). */
  readonly flags: Readonly<Record<EdgeFlag, K<boolean>>>;
  /** DEF-10: offroad flag OR surface == offroad. */
  readonly offroad_any: K<boolean>;
  readonly weather: ResolvedWeather;
  /** The canonical graph edge (attributes, geometry, extra provenance). */
  readonly edge: GraphEdge;
  /** Raw attribute evidence from the inline or shared profile. */
  readonly provenance?: import('../parse/provenance.ts').RoadProvenance;
}

/** Leg = path between consecutive mandatory points of a day. Factor location "участок" (ТЗ L114). */
export interface LegEvaluation {
  readonly id: string;
  readonly day: number;
  readonly day_index: number;
  readonly index: number;
  readonly from: NodeId;
  readonly to: NodeId;
  /** Unknown when a node is not in the graph or there is no directed path (ADR-003). */
  readonly edges: K<readonly EdgeVisit[]>;
  readonly distance_nkm: K<Nkm>;
  readonly drive_ns: K<Ns>;
  readonly depart: K<Instant>;
  readonly arrive: K<Instant>;
}

/** Stop applied to the schedule (ТЗ L69 «время прибытия включает остановки»; DEF-17). */
export interface StopEvaluation {
  readonly node: NodeId;
  readonly day: number;
  readonly duration_ns: K<Ns>;
  /** Index in the day's mandatory points where it applies, or null if applied at an intermediate node. */
  readonly point_index: number | null;
  /** Edge seq after which the dwell is inserted; null if the stop node is not on the day's path (ignored). */
  readonly after_seq: number | null;
  readonly applied: boolean;
  readonly path: string;
}

/** Arrival at a mandatory point (for after_sunset and the schedule). */
export interface PointArrival {
  readonly node: NodeId;
  readonly day: number;
  readonly day_index: number;
  /** Index in days[day_index].nodes. */
  readonly index: number;
  /** Incoming leg ID, null for the first point of a day. */
  readonly leg_id: string | null;
  /** For index 0: the day's start_at (departure). Otherwise arrival (ТЗ L69: includes earlier stops). */
  readonly arrive: K<Instant>;
  /** arrive + dwell at this point. */
  readonly depart: K<Instant>;
  readonly is_day_start: boolean;
  readonly is_day_end: boolean;
  readonly is_trip_end: boolean;
  /** Union of types from trip points/point_types, graph node feature, parkings at the node. */
  readonly types: readonly PointType[];
  readonly has_input_night_window: boolean;
  /**
   * Night windows relevant to this arrival: input windows for this node (all of them), else NOAA windows
   * (previous evening → this morning, this evening → next morning) around the arrival date.
   * Unknown if neither input windows nor coordinates are available (DEF-05).
   */
  readonly night_windows: K<readonly NightWindowEval[]>;
  readonly coordinates: LonLat | null;
}

export interface DayEvaluation {
  readonly day: number;
  readonly index: number;
  readonly nodes: readonly NodeId[];
  readonly start: K<Instant>;
  readonly legs: readonly LegEvaluation[];
  readonly arrivals: readonly PointArrival[];
  readonly stops: readonly StopEvaluation[];
  readonly distance_nkm: K<Nkm>;
  /** Σ drive time of the day's edges, no stops, across midnight (ТЗ L69, long_drive L93). */
  readonly drive_ns: K<Ns>;
  /** All edge visits of the day in order. Unknown if any leg is unknown. */
  readonly edges: K<readonly EdgeVisit[]>;
}

// ───────────────────────────── fuel / coverage / water ─────────────────────────────

/** Fuel interval (ТЗ §4.3 L72). ID `<start node>-<end node>` (DEF-13). Located at the end day (ТЗ L114). */
export interface FuelInterval {
  readonly id: string;
  readonly index: number;
  readonly start_node: NodeId;
  readonly end_node: NodeId;
  readonly start_day: number;
  readonly end_day: number;
  /** seq range [first_seq, last_seq] of edges; empty interval has first_seq > last_seq. */
  readonly first_seq: number;
  readonly last_seq: number;
  readonly edge_ids: readonly EdgeId[];
  readonly length_nkm: K<Nkm>;
  /** Range available at the interval start in nkm: full × fraction at trip start, full after a station. */
  readonly start_range_nkm: K<Ratio>;
  readonly start_reason: 'trip_start' | 'refuel';
  readonly end_reason: 'station' | 'finish';
}
export interface FuelEvaluation {
  readonly full_range_nkm: K<Nkm>;
  readonly fuel_fraction: K<Nano>;
  readonly start_range_nkm: K<Ratio>;
  /** Available stations that lie on the chosen path (node + first seq where reached). */
  readonly stations_on_path: readonly { node: NodeId; seq_before: number; station: FuelStation }[];
  /** Unknown if the route is unknown. */
  readonly intervals: K<readonly FuelInterval[]>;
}

/** Continuous run of consecutive no_coverage edges along the trip (ТЗ L73, L81). Crosses legs and days. */
export interface CoverageGap {
  readonly id: string;
  readonly index: number;
  readonly start_node: NodeId;
  readonly end_node: NodeId;
  readonly start_day: number;
  readonly end_day: number;
  readonly first_seq: number;
  readonly last_seq: number;
  readonly edge_ids: readonly EdgeId[];
  readonly length_nkm: K<Nkm>;
  readonly drive_ns: K<Ns>;
}

export interface WaterEvaluation {
  readonly water_l: K<Nano>;
  readonly people: K<number>;
  /** Number of trip days = days.length (ТЗ L73). */
  readonly days: number;
  /** water_l / people / days, litres (exact). */
  readonly per_person_day_l: K<Ratio>;
}

export interface VehicleEvaluation {
  readonly drive_raw: string | null;
  /** DEF-11: 4WD/AWD/4x4 → true; 2WD/FWD/RWD → false; else Unknown. */
  readonly four_wd: K<boolean>;
  readonly vehicles: K<number>;
}

// ───────────────────────────── points of interest ─────────────────────────────

export interface ParkingEvaluation {
  readonly id: string;
  readonly parking: Parking;
  readonly node: NodeId | null;
  readonly day: K<number>;
  readonly cliff_distance_m: K<Nano>;
  readonly cliff_source: 'input' | 'layer' | null;
  readonly path: string;
}

export interface SacredVisit {
  readonly node: NodeId;
  readonly place_id: string | null;
  readonly name: string | null;
  readonly day: number;
  /** Mandatory point index or null if the node is passed as an intermediate node. */
  readonly point_index: number | null;
  readonly first_seq: number | null;
  readonly sacred: SacredPoint;
}

/** Route enters a permit zone (ТЗ L99). `restricted_flag` hits come from the edge flag `restricted`. */
export interface PermitHit {
  readonly zone_id: string;
  readonly zone: PermitZone | null;
  readonly via: 'edge' | 'node' | 'segment' | 'polygon' | 'restricted_flag';
  readonly day: number;
  readonly edge_id: EdgeId | null;
  readonly node: NodeId | null;
  readonly seq: number | null;
}

// ───────────────────────────── input issues ─────────────────────────────

/** Every mandatory-candidate field the parser found absent/null/invalid. RISK's mandatory list filters these. */
export interface InputIssue {
  readonly path: string;
  readonly kind: 'missing' | 'null' | 'invalid';
  readonly message: string;
}

// ───────────────────────────── the evaluation ─────────────────────────────

export interface TripEvaluation {
  readonly trip_id: string;
  readonly input: TripInput;
  readonly origin: TimeOrigin | null;
  readonly days: readonly DayEvaluation[];
  /** Whole-trip edge sequence (concatenation of all legs of all days). Unknown if any leg is unknown. */
  readonly edges: K<readonly EdgeVisit[]>;
  readonly distance_nkm: K<Nkm>;
  readonly drive_ns: K<Ns>;
  readonly fuel: FuelEvaluation;
  readonly coverage_gaps: K<readonly CoverageGap[]>;
  readonly water: WaterEvaluation;
  readonly vehicle: VehicleEvaluation;
  readonly people: K<number>;
  readonly parkings: readonly ParkingEvaluation[];
  readonly sacred_visits: readonly SacredVisit[];
  readonly permit_hits: readonly PermitHit[];
  readonly issues: readonly InputIssue[];
  /** Input keys that were absent and defaulted (e.g. `fuel_stations` → [] «Заправок нет», T-001). */
  readonly defaulted: readonly string[];
  readonly warnings: readonly CoreWarning[];
}

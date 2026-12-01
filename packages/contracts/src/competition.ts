// Contract area: competition
// Owner: CORE (S1). Factor codes are fixed by the ТЗ; mitigation codes are owned by RISK (S4).
// Scope: ТЗ §5 I/O — trips_*.jsonl, geo/roads.geojson, qa_*.jsonl, assess.jsonl, answers.jsonl,
//        calc sidecar (<out>.calc.jsonl), citations, SOS request/result for `safetrip sos`.
// Status: v1 (S1 CORE, 2026-11-29). Changes after merge are additive only; breaking changes via orchestrator.
// Rules: types + constants + pure validators only, no runtime deps.
//
// Line references "ТЗ L<n>" point to references/official_case.txt.
// DEF-xx / CM-xx / AT-xx point to docs/requirements.md and docs/compliance_matrix.md.
//
// Two layers of input types:
//  * `Raw*`  — what the jury may send. The parser (@remiel/core/parse) is a tolerant reader: it accepts
//              the synonyms listed in comments, records every interpretation in `warnings`, and never
//              throws on a single bad line (one output per input ID, requirements §12).
//  * canonical (`TripInput`, `GraphEdge`, `Question`) — what the parser produces. All downstream code
//              (model, routing, risk, ai) reads only canonical shapes.
// Output types are canonical only; key order of JSON output is fixed by the serializers in apps/cli
// (ТЗ keys first, in the order of the ТЗ §5.1 example, then our extensions).

// ───────────────────────────── primitives ─────────────────────────────

/** ISO-8601 instant with offset, e.g. "2026-11-28T14:00:00+05:00" (ТЗ L139: «время со смещением UTC+5»). */
export type IsoDateTime = string;
/** Graph node ID. Numeric JSON IDs are converted with String(x) (ADR-003). */
export type NodeId = string;
/** Graph edge ID. Ordinal comparison by Unicode code points (DEF-02, ADR-003). */
export type EdgeId = string;
/** GeoJSON position, [longitude, latitude] (ТЗ L139: «координаты GeoJSON в порядке „долгота, широта“»). */
export type LonLat = [lon: number, lat: number];
export type Lang = 'kk' | 'ru' | 'en';
export const LANGS: readonly Lang[] = Object.freeze(['kk', 'ru', 'en'] as Lang[]);

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [k: string]: JsonValue };

// ───────────────────────────── codes ─────────────────────────────

/** The 12 factor codes of ТЗ §4.5 (L77–L102). Order = ТЗ table order (used for deterministic output order). */
export const FACTOR_CODES = Object.freeze([
  'fuel_gap',               // L79: interval length > 80% of range available at its start
  'no_coverage_long',       // L81: continuous no-coverage run > 100 km OR drive time on it > 120 min
  'sor_wet',                // L83: edge with sor AND rain_72h on it > 5 mm
  'after_sunset',           // L85: arrival at overnight/settlement strictly inside (sunset, next sunrise)
  'heat_water',             // L87: temp on route > 38 °C AND water < 5 l per person per day
  'single_vehicle_offroad', // L89: one vehicle AND edge both offroad and no coverage
  'vehicle_mismatch',       // L91: edge requires_4wd AND vehicle not 4WD
  'long_drive',             // L93: drive time per day > 480 min
  'wind_dust',              // L95: open edge AND gust forecast > 15 m/s
  'cliff_camp',             // L97: parking/overnight to cliff line < 30 m
  'permit_required',        // L99: route enters a zone that requires a permit
  'sacred_site_rules',      // L101: route visits a sacred site; rules from its KB record
] as const);
export type FactorCode = (typeof FACTOR_CODES)[number];

/** Factors that make the trip red on their own (ТЗ §4.6 L107–L108). */
export const RED_FACTORS: readonly FactorCode[] = Object.freeze(['fuel_gap', 'sor_wet', 'vehicle_mismatch'] as FactorCode[]);
/** Red if both present anywhere in the trip (ТЗ L108). */
export const RED_PAIR: readonly [FactorCode, FactorCode] = Object.freeze(['no_coverage_long', 'single_vehicle_offroad'] as [FactorCode, FactorCode]);
/** Does not raise the level to yellow (ТЗ L110, L112). */
export const NEUTRAL_FACTORS: readonly FactorCode[] = Object.freeze(['sacred_site_rules'] as FactorCode[]);

/** Trip level (ТЗ §4.6 + L75: `insufficient_data` when a mandatory value is missing; ADR-005 literal). */
export const RISK_LEVELS = Object.freeze(['red', 'yellow', 'green', 'insufficient_data'] as const);
export type RiskLevel = (typeof RISK_LEVELS)[number];

/**
 * Mitigation code from data/mitigations.csv (ТЗ §4.7 L115). Owned by RISK (S4); the list lives in the CSV,
 * not here. Known from the ТЗ: `fuel_at_start` (L166).
 */
export type MitigationCode = string;

/** Surface classes and their speeds, ТЗ §4.1 L58–L67. */
export const SURFACES = Object.freeze(['asphalt', 'gravel', 'dirt', 'offroad'] as const);
export type Surface = (typeof SURFACES)[number];
export const SURFACE_SPEED_KMH: Readonly<Record<Surface, number>> = Object.freeze({
  asphalt: 60, // «Асфальт 60»
  gravel: 40,  // «Грейдер 40»
  dirt: 30,    // «Грунт 30»
  offroad: 15, // «Бездорожье 15»
});
/**
 * Tolerant-reader synonyms for `surface` (case-insensitive, trimmed). Anything else → UNKNOWN surface + warning.
 * ru/kk names from the ТЗ table, common OSM-ish words.
 */
export const SURFACE_SYNONYMS: Readonly<Record<string, Surface>> = Object.freeze({
  asphalt: 'asphalt', paved: 'asphalt', 'асфальт': 'asphalt', 'асфальта': 'asphalt', concrete: 'asphalt',
  gravel: 'gravel', graded: 'gravel', grader: 'gravel', 'грейдер': 'gravel', 'гравий': 'gravel', compacted: 'gravel',
  dirt: 'dirt', ground: 'dirt', earth: 'dirt', unpaved: 'dirt', 'грунт': 'dirt', 'грунтовка': 'dirt', track: 'dirt',
  offroad: 'offroad', 'off-road': 'offroad', off_road: 'offroad', 'бездорожье': 'offroad', none: 'offroad',
});

/** Point types of a trip (ТЗ L149 «типы точек»; L69/L85 «точки ночёвки и посёлки»). */
export const POINT_TYPES = Object.freeze(['start', 'finish', 'waypoint', 'settlement', 'overnight', 'camp', 'sacred', 'fuel', 'sight'] as const);
export type PointType = (typeof POINT_TYPES)[number];
/** Tolerant synonyms for point types. Unknown strings are kept as-is in `PointInfo.type_raw` + warning. */
export const POINT_TYPE_SYNONYMS: Readonly<Record<string, PointType>> = Object.freeze({
  start: 'start', origin: 'start', finish: 'finish', end: 'finish', destination: 'finish',
  waypoint: 'waypoint', via: 'waypoint', point: 'waypoint',
  settlement: 'settlement', village: 'settlement', town: 'settlement', city: 'settlement', locality: 'settlement',
  'посёлок': 'settlement', 'поселок': 'settlement', 'село': 'settlement', 'город': 'settlement', 'ауыл': 'settlement',
  overnight: 'overnight', night: 'overnight', lodging: 'overnight', stay: 'overnight', hotel: 'overnight', guesthouse: 'overnight',
  'ночёвка': 'overnight', 'ночевка': 'overnight',
  camp: 'camp', camping: 'camp', campsite: 'camp', 'стоянка': 'camp', 'лагерь': 'camp',
  sacred: 'sacred', sacred_site: 'sacred', shrine: 'sacred', mosque: 'sacred', necropolis: 'sacred',
  fuel: 'fuel', fuel_station: 'fuel', gas_station: 'fuel', 'заправка': 'fuel', 'азс': 'fuel',
  sight: 'sight', attraction: 'sight', viewpoint: 'sight', poi: 'sight',
});

/** Drive values treated as all-wheel/four-wheel drive (DEF-11, case-insensitive). */
export const FOUR_WD_VALUES: readonly string[] = Object.freeze(['4wd', 'awd', '4x4', 'full', 'полный', '4х4']);
/** Drive values treated as NOT 4WD (DEF-11). Anything else → UNKNOWN. */
export const TWO_WD_VALUES: readonly string[] = Object.freeze(['2wd', 'fwd', 'rwd', '4x2', 'передний', 'задний']);

// ───────────────────────────── citations ─────────────────────────────

/** `kb:place:<id>#<field>` (ТЗ §4.9 L135). Field is a top-level KB field (`rules`, `description`, `hours`, …). */
export type KbCitation = `kb:place:${string}#${string}`;
/** `calc:<trip_id>#<part>` (ТЗ §4.9 L135). Without trip_id: `calc:<qid>#<part>` (DEF-15). */
export type CalcCitation = `calc:${string}#${string}`;
export type Citation = KbCitation | CalcCitation;

/**
 * Well-known calc parts (DEF-15). Parts are free-form strings; these are the ones CORE emits.
 * `route` — whole trip route + schedule (Q-001 cites `calc:T-001#route`, ТЗ L190).
 */
export const CALC_PARTS = Object.freeze([
  'route',        // per-day legs, distances, drive times, arrivals (schedule)
  'fuel',         // fuel intervals (§4.3)
  'coverage',     // continuous no-coverage runs (§4.3)
  'water',        // water per person per day (§4.3)
  'sun',          // night windows used per arrival point (§4.2)
  'nearest_fuel', // ask: nearest available station from context.node (§4.8)
  'eta',          // ask: arrival at context.target from context.node at context.now (§4.8)
] as const);
export type CalcPart = (typeof CALC_PARTS)[number] | `segment:${string}` | `day:${number}` | (string & {});

export function isKbCitation(s: unknown): s is KbCitation {
  return typeof s === 'string' && /^kb:place:[^#\s]+#[^#\s]+$/u.test(s);
}
export function isCalcCitation(s: unknown): s is CalcCitation {
  return typeof s === 'string' && /^calc:[^#\s]+#[^\s]+$/u.test(s);
}
export function isCitation(s: unknown): s is Citation {
  return isKbCitation(s) || isCalcCitation(s);
}
export type ParsedCitation =
  | { kind: 'kb'; place_id: string; field: string }
  | { kind: 'calc'; owner_id: string; part: string };
/** Pure parser for citation strings; returns null for invalid strings. */
export function parseCitation(s: string): ParsedCitation | null {
  if (isKbCitation(s)) {
    const body = s.slice('kb:place:'.length);
    const i = body.indexOf('#');
    return { kind: 'kb', place_id: body.slice(0, i), field: body.slice(i + 1) };
  }
  if (isCalcCitation(s)) {
    const body = s.slice('calc:'.length);
    const i = body.indexOf('#');
    return { kind: 'calc', owner_id: body.slice(0, i), part: body.slice(i + 1) };
  }
  return null;
}
export function kbCitation(placeId: string, field: string): KbCitation {
  return `kb:place:${placeId}#${field}`;
}
export function calcCitation(ownerId: string, part: string): CalcCitation {
  return `calc:${ownerId}#${part}`;
}

export function isFactorCode(s: unknown): s is FactorCode {
  return typeof s === 'string' && (FACTOR_CODES as readonly string[]).includes(s);
}
export function isRiskLevel(s: unknown): s is RiskLevel {
  return typeof s === 'string' && (RISK_LEVELS as readonly string[]).includes(s);
}

// ═════════════════════════════ GRAPH INPUT (geo/roads.geojson) ═════════════════════════════
// ТЗ L144–L145: directed edges — ID, start and end node, length in km, surface (asphalt, gravel, dirt, offroad),
// flags offroad, requires_4wd, no_coverage, sor, open_terrain, restricted.
// `--graph` replaces the graph with the jury's graph (ТЗ L154).

/** Boolean edge flags of ТЗ L145. Missing flag → false + data-quality warning (DEF-07). */
export const EDGE_FLAGS = Object.freeze(['offroad', 'requires_4wd', 'no_coverage', 'sor', 'open_terrain', 'restricted'] as const);
export type EdgeFlag = (typeof EDGE_FLAGS)[number];

/**
 * Raw edge properties as the jury may send them. Tolerant synonyms (parser):
 *  - id:        `id` | feature.id | `edge_id` | `osm_id`+`way` (numbers → String)
 *  - from/to:   `from`|`u`|`source`|`start`|`from_node`|`start_node`|`a`  /  `to`|`v`|`target`|`end`|`to_node`|`end_node`|`b`
 *  - length_km: `length_km`|`len_km`|`km`|`length` (km) | `length_m`|`len_m`|`meters` (m → /1000, exact decimal)
 *               If absent: UNKNOWN (no geometry-based length unless explicitly enabled; requirements DEF-07).
 *  - surface:   `surface`|`coverage`|`road_type`|`type` (see SURFACE_SYNONYMS)
 *  - flags:     booleans, or "true"/"false"/"yes"/"no"/1/0; `no_coverage` also from `coverage: false` / `has_coverage: false`;
 *               `requires_4wd` also `4wd`/`needs_4wd`/`awd_required`.
 * Feature geometry: LineString (or MultiLineString) used for drawing, node coordinates (sun), polygons (permits).
 */
export interface RawEdgeProperties {
  id?: string | number;
  from?: string | number;
  to?: string | number;
  length_km?: number | string;
  surface?: string;
  offroad?: unknown;
  requires_4wd?: unknown;
  no_coverage?: unknown;
  sor?: unknown;
  open_terrain?: unknown;
  restricted?: unknown;
  [k: string]: unknown;
}

/** GeoJSON geometry subset accepted by the reader. */
export type GeoJsonGeometry =
  | { type: 'Point'; coordinates: LonLat }
  | { type: 'LineString'; coordinates: LonLat[] }
  | { type: 'MultiLineString'; coordinates: LonLat[][] }
  | { type: 'Polygon'; coordinates: LonLat[][] }
  | { type: 'MultiPolygon'; coordinates: LonLat[][][] };

export interface RawFeature {
  type: 'Feature';
  id?: string | number;
  geometry: GeoJsonGeometry | null;
  properties: RawEdgeProperties | RawNodeProperties | null;
}
/**
 * Optional Point features describe nodes: `{ id|node|node_id, type?, name?, place_id? }`.
 * They give node coordinates (for NOAA sun, DEF-05) and node types (settlement, overnight, fuel, sacred).
 * Otherwise node coordinates are taken from the first/last vertex of incident edge LineStrings.
 */
export interface RawNodeProperties {
  id?: string | number;
  node?: string | number;
  type?: string;
  name?: string;
  place_id?: string;
  [k: string]: unknown;
}
export interface RawFeatureCollection {
  type: 'FeatureCollection';
  features: RawFeature[];
  [k: string]: unknown;
}

/** Canonical edge after parsing (ТЗ L145). */
export interface GraphEdge {
  id: EdgeId;
  from: NodeId;
  to: NodeId;
  /** Exact decimal string of the length as given (e.g. "60", "0.1"); fixed-point conversion in @remiel/core/num. */
  length_km: string | null;
  surface: Surface | null;
  offroad: boolean;
  requires_4wd: boolean;
  no_coverage: boolean;
  sor: boolean;
  open_terrain: boolean;
  restricted: boolean;
  /** Which flags were absent and defaulted to false (DEF-07). */
  defaulted_flags: EdgeFlag[];
  geometry: LonLat[] | null;
  /** Non-ТЗ properties are preserved (e.g. DATA-GEO provenance/confidence, see contracts/geo.ts). */
  extra: Record<string, JsonValue>;
}

export interface GraphNode {
  id: NodeId;
  coordinates: LonLat | null;
  /** Where coordinates came from. */
  coord_source: 'node_feature' | 'edge_geometry' | null;
  type: PointType | null;
  name: string | null;
  place_id: string | null;
}

// ═════════════════════════════ TRIP INPUT (trips_*.jsonl) ═════════════════════════════
// ТЗ L148–L149: trip ID, days, mandatory nodes, start time, stops, point types, night_windows (optional, §4.2),
// parkings with coordinates and distance to cliff; vehicle (drive, range, fuel fraction), number of vehicles and
// people, water, weather by days and segments (temperature, gusts, 72 h precipitation), available fuel stations,
// permit zones, sacred points. Example: ТЗ §5.1 L167–L173.

/** Night window for a node (ТЗ L69, L168–L170). */
export interface NightWindow {
  node: NodeId;
  sunset_at: IsoDateTime;
  next_sunrise_at: IsoDateTime;
}

/**
 * Stop (ТЗ L69 «время прибытия включает остановки»). Dwell at a node of the day's path.
 * Tolerant synonyms: node ← `node`|`at`|`point`|`node_id`|`place`; duration ← `duration_min`|`minutes`|`min`|
 * `dwell_min`|`stop_min`|`duration` (number = minutes, or ISO-8601 "PT1H30M") | `duration_h`|`hours` (×60).
 * A bare string "B" means a stop at B with duration UNKNOWN; `{node:"B", duration_min: 30}` is canonical.
 * Semantics (DEF-17, CORE): dwell is added at the first arrival at that node on that day (after arrival,
 * before departure). A stop at a node not on the day's path → warning, ignored for timing.
 * Stops of the final node of a day do not affect that day's arrival (they shift nothing).
 */
export interface Stop {
  node: NodeId;
  /** Exact decimal minutes as string, or null if not parseable (→ UNKNOWN schedule). */
  duration_min: string | null;
  /** Optional explicit day (when stops are listed at trip level). */
  day?: number;
}

/**
 * Point info (ТЗ L149 «типы точек»). Accepted as:
 *  - `points: [{ node, type, name?, place_id?, coordinates? }]` (trip or day level)
 *  - `point_types: { "<node>": "<type>" }` (trip or day level)
 *  - `nodes: [{ id|node, type }]` inside days (objects instead of strings)
 */
export interface PointInfo {
  node: NodeId;
  type: PointType | null;
  type_raw?: string;
  name?: string;
  place_id?: string;
  coordinates?: LonLat;
}

/**
 * Parking / camp / overnight stay (ТЗ L149 «стоянки с координатами и расстоянием до обрыва»; L97 cliff_camp).
 * Tolerant: list key `parkings`|`camps`|`parking`|`stays`|`campsites`|`overnights` (trip or day level).
 * cliff distance ← `cliff_distance_m`|`distance_to_cliff_m`|`cliff_m`|`dist_to_cliff_m`.
 * coordinates ← `coordinates`|`coords`|`lonlat`|`location`(GeoJSON Point)|`lon`+`lat`.
 */
export interface Parking {
  /** Parking ID; default `<node>` or `parking-<day>-<index>` (warning). Used as factor location of cliff_camp. */
  id: string;
  node?: NodeId;
  day?: number;
  kind?: 'parking' | 'camp' | 'overnight';
  coordinates?: LonLat;
  /** Exact decimal metres as string; null = given but unparseable; undefined = not given. */
  cliff_distance_m?: string | null;
}

/**
 * Weather values (ТЗ L149: temperature, gusts, 72 h precipitation; L87, L95, L83).
 * Synonyms: temp_c ← `temp_c`|`temperature_c`|`temp`|`t_max_c`|`tmax_c`; gust_m_s ← `gust_m_s`|`gusts_m_s`|`gust`|`wind_gust_m_s`;
 * rain_72h_mm ← `rain_72h_mm`|`precip_72h_mm`|`precipitation_72h_mm`|`rain_mm`|`rain`.
 * Values are exact decimal strings (null = given but unparseable).
 */
export interface WeatherValues {
  temp_c?: string | null;
  gust_m_s?: string | null;
  rain_72h_mm?: string | null;
}
/** Override for a segment (`"A-C"`, or `from`+`to` mandatory points) or a single edge. */
export interface WeatherOverride extends WeatherValues {
  segment?: string;
  from?: NodeId;
  to?: NodeId;
  edge?: EdgeId;
}
export interface WeatherDay extends WeatherValues {
  day: number;
  segments?: WeatherOverride[];
}
/**
 * Canonical weather (DEF-12): lookup order edge → segment → day → trip.
 * Raw accepted forms: object for the whole trip (ТЗ L173); array of per-day objects `[{day, ...}]`;
 * object `{ days: [...], segments: [...] }`; `days[i].weather` object; `segments`/`edges` override arrays or maps.
 */
export interface TripWeather extends WeatherValues {
  days?: WeatherDay[];
  segments?: WeatherOverride[];
}

/**
 * Vehicle (ТЗ L149 «машина (привод, запас хода, доля топлива)»; example L171).
 * Synonyms: drive ← `drive`|`drivetrain`|`drive_type`; full_range_km ← `full_range_km`|`range_km`|`tank_range_km`|`full_tank_km`;
 * fuel_fraction ← `fuel_fraction`|`fuel_share`|`fuel_level`|`fuel` (0..1; a value in (1,100] with `%` or key `fuel_percent` → /100 + warning).
 */
export interface Vehicle {
  drive: string | null;
  full_range_km: string | null;
  fuel_fraction: string | null;
}

/**
 * Available fuel station (ТЗ L72: «заправка доступна, если она указана во входе как доступная по сценарию»).
 * Raw forms: `"N"` (node id) or `{ node|id|at, name?, place_id?, available? }`. `available: false` entries are kept
 * but not used for refuelling. Keys: `fuel_stations`|`available_fuel`|`refuel_nodes`|`fuel`|`stations`|`fuel_available`.
 */
export interface FuelStation {
  node: NodeId;
  available: boolean;
  name?: string;
  place_id?: string;
}

/**
 * Zone requiring a permit (ТЗ L99, L149 «зоны с пропуском»). Membership of the route by any of:
 * explicit `edges`, explicit `nodes`, `polygon` (GeoJSON Polygon/MultiPolygon vs edge geometry), or `segments`.
 * Keys: `permit_zones`|`permits`|`restricted_zones`|`zones`. Edge flag `restricted` is reported separately.
 */
export interface PermitZone {
  id: string;
  name?: string;
  edges?: EdgeId[];
  nodes?: NodeId[];
  segments?: string[];
  polygon?: GeoJsonGeometry;
  place_id?: string;
}

/**
 * Sacred point (ТЗ L101, L149 «сакральные точки»). Raw: `"N"` or `{ node, place_id?, name? }`.
 * Keys: `sacred_points`|`sacred_sites`|`sacred`. Rules come from `kb:place:<place_id>#rules` (ТЗ L102).
 */
export interface SacredPoint {
  node: NodeId;
  place_id?: string;
  name?: string;
}

export interface TripDay {
  /** 1-based day number (ТЗ L167 "day": 1). If absent: index+1 + warning. */
  day: number;
  /** Mandatory points in order (ТЗ L57, L167). */
  nodes: NodeId[];
  /** Departure time of the day (ТЗ L168). Synonyms: `start_at`|`start`|`departure`|`depart_at`|`start_time`. */
  start_at: IsoDateTime | null;
  /** Stops (ТЗ L168 "stops": []). Explicit [] is a value, not a missing field (ADR-005 §2). */
  stops?: Stop[];
  /** Optional (ТЗ L149 «night_windows (необязательно, раздел 4.2)»). */
  night_windows?: NightWindow[];
  points?: PointInfo[];
  parkings?: Parking[];
  weather?: WeatherValues & { segments?: WeatherOverride[] };
}

/** Canonical trip record (one JSONL line). Optional `?` = may be absent in input; presence is tracked by the parser. */
export interface TripInput {
  trip_id: string;
  days: TripDay[];
  vehicle: Vehicle | null;
  /** Number of vehicles (ТЗ L149, L171 "vehicles": 1). Synonyms: `vehicles`|`vehicle_count`|`cars`|`n_vehicles`. */
  vehicles: number | null;
  /** Number of people (L172). Synonyms: `people`|`persons`|`group_size`|`pax`|`n_people`. */
  people: number | null;
  /** Total water, litres, exact decimal string (L172 "water_l": 12). Synonyms: `water_l`|`water_liters`|`water_litres`|`water`. */
  water_l: string | null;
  weather: TripWeather | null;
  points?: PointInfo[];
  parkings?: Parking[];
  fuel_stations?: FuelStation[];
  permit_zones?: PermitZone[];
  sacred_points?: SacredPoint[];
  /** Unknown top-level keys are preserved for diagnostics. */
  extra?: Record<string, JsonValue>;
}

// ═════════════════════════════ QUESTION INPUT (qa_*.jsonl) ═════════════════════════════
// ТЗ L150–L151: qid, lang, question; for a trip question — context with trip_id, current node, time, target
// and, if needed, remaining fuel. Example L187–L188.

export interface QuestionContext {
  trip_id?: string;
  /** Current location as a graph node (ТЗ L118). Synonyms: `node`|`current_node`|`at`|`position`. */
  node?: NodeId;
  /** Target node. Synonyms: `target`|`to`|`destination`|`goal`. */
  target?: NodeId;
  /** Current time. Synonyms: `now`|`time`|`at_time`|`current_time`. */
  now?: IsoDateTime;
  /** Remaining fuel as fraction of full tank (L151 «остаток топлива»). Synonyms: `fuel`|`fuel_fraction`|`fuel_left`. */
  fuel_fraction?: string;
  /** Remaining range in km if given directly. Synonyms: `range_km`|`fuel_km`|`remaining_range_km`. */
  range_km?: string;
  [k: string]: JsonValue | undefined;
}

export interface Question {
  qid: string;
  /** Priority over auto-detection (ТЗ L118). Absent/invalid → detected by AI + warning. */
  lang: Lang | null;
  question: string;
  context?: QuestionContext;
}

// ═════════════════════════════ ASSESS OUTPUT (assess.jsonl) ═════════════════════════════
// ТЗ L174–L185 (example), L114 localisation, L75 insufficient_data. One record per input trip ID.

/** Route segment = leg between consecutive mandatory points of a day (T-001: "A-C", L176). */
export interface SegmentOut {
  /** `<from>-<to>` of the mandatory points (DEF-13). */
  id: string;
  /** Rounded to 0.1 km for display only (ТЗ L75). */
  distance_km: number;
  /** Rounded to the minute for display only (ТЗ L75). */
  drive_min: number;
  // ── extensions (after ТЗ keys) ──
  day?: number;
  from?: NodeId;
  to?: NodeId;
  edges?: EdgeId[];
  /** Arrival at `to`, ISO with +05:00 (ТЗ L69). */
  arrive_at?: IsoDateTime;
}

/**
 * Factor occurrence (ТЗ L114: code, segment/point ID, day, observed value).
 * `segment` is the location ID: leg ID, edge ID, interval ID (`<start>-<end>`), point/parking/zone ID, or
 * `day-<n>` for long_drive (DEF-08). Dedup key = (code, segment, day) (ТЗ L114).
 */
export interface FactorOut {
  code: FactorCode;
  segment: string;
  day: number;
  /** Observed numbers (unrounded comparisons happened before; values here are display-rounded). */
  evidence: Record<string, JsonValue>;
  // ── extensions ──
  location_kind?: 'segment' | 'edge' | 'interval' | 'point' | 'parking' | 'zone' | 'day';
}

/** Mitigation (ТЗ L115, L179). Dedup: same code for the same place once per trip. */
export interface MitigationOut {
  code: MitigationCode;
  /** Mitigation parameter (ТЗ L253 metric key (trip_id, code, parameter)); omitted when the mitigation has none. */
  parameter?: JsonValue;
  // ── extensions ──
  segment?: string;
  factors?: FactorCode[];
  text_ru?: string;
  text_kk?: string;
  text_en?: string;
}

export interface CoreWarning {
  /** Stable machine code, e.g. `edge_flag_defaulted`, `unknown_key`, `stop_not_on_path`, `parse_error`. */
  code: string;
  /** JSON path into the input, e.g. `days[0].stops[1].duration_min`. */
  path?: string;
  message: string;
}

export interface AssessRecord {
  trip_id: string;
  risk: RiskLevel;
  segments: SegmentOut[];
  factors: FactorOut[];
  mitigations: MitigationOut[];
  summary_ru: string;
  summary_kk: string;
  summary_en: string;
  // ── extensions (always emitted, in this order) ──
  /** Every missing mandatory value as an input path (ТЗ L75, ADR-005). Empty unless risk = insufficient_data. */
  missing_fields: string[];
  warnings: CoreWarning[];
  /** Points into the calc sidecar, e.g. `calc:T-001#route`. */
  calc_ref: CalcCitation | null;
}
/** Order of keys in serialized assess records (ТЗ example first). */
export const ASSESS_KEY_ORDER: readonly (keyof AssessRecord)[] = Object.freeze([
  'trip_id', 'risk', 'segments', 'factors', 'mitigations', 'summary_ru', 'summary_kk', 'summary_en',
  'missing_fields', 'warnings', 'calc_ref',
] as (keyof AssessRecord)[]);

// ═════════════════════════════ ASK OUTPUT (answers.jsonl) ═════════════════════════════
// ТЗ L189–L190: { qid, answer, citations, abstained }; L135: full refusal → abstained = true, citations may be [];
// partial → answer the confirmed part, name the missing part, abstained = false.

export interface AnswerRecord {
  qid: string;
  answer: string;
  citations: Citation[];
  abstained: boolean;
  // ── extensions ──
  /** Language of the answer (= question lang, ТЗ L118). */
  lang: Lang;
  /** Names of missing facts/inputs (ТЗ L52, L133). Empty when nothing is missing. */
  missing: string[];
  warnings: CoreWarning[];
}
export const ANSWER_KEY_ORDER: readonly (keyof AnswerRecord)[] = Object.freeze([
  'qid', 'answer', 'citations', 'abstained', 'lang', 'missing', 'warnings',
] as (keyof AnswerRecord)[]);

// ═════════════════════════════ CALC SIDECAR (<out>.calc.jsonl) ═════════════════════════════
// ТЗ L135: «Ссылка должна открываться в приложении». DEF-15: assess and ask write calc records next to --out.

export interface CalcRecord {
  ref: CalcCitation;
  /** trip_id, or qid when the question has no trip. */
  owner_id: string;
  part: CalcPart;
  /** Human-readable title per language (for the citation viewer). */
  title: Record<Lang, string>;
  /** Computed values, display-rounded (km 0.1, min 1), ISO times with +05:00. Exact values in `exact`. */
  values: Record<string, JsonValue>;
  /** Exact fixed-point values as decimal strings (nano-km, nanoseconds), for audit. */
  exact?: Record<string, JsonValue>;
  /** Which inputs were used (paths) and their source (input / noaa / graph / kb). */
  inputs?: Record<string, JsonValue>;
  method?: string;
}
export const CALC_KEY_ORDER: readonly (keyof CalcRecord)[] = Object.freeze([
  'ref', 'owner_id', 'part', 'title', 'values', 'exact', 'inputs', 'method',
] as (keyof CalcRecord)[]);

// ═════════════════════════════ SOS (`safetrip sos`) ═════════════════════════════
// ТЗ §4.10 L136–L137: incident description + check-in time; text ≤ 160 Latin chars: coordinates, people, vehicle,
// water left, short description. No coordinates → ask for them. Status «Подготовлено к отправке».

export interface SosRequest {
  description: string;
  /** Planned return / check-in time, stored locally (L137). */
  checkin_at?: IsoDateTime;
  coordinates?: LonLat;
  people?: number;
  vehicle?: string;
  water_l?: string;
  trip_id?: string;
  lang?: Lang;
}
export type SosStatus = 'prepared' | 'needs_coordinates';
export interface SosResult {
  /** Printable ASCII, ≤ 160 chars (DEF-16). Empty when status = needs_coordinates. */
  text: string;
  length: number;
  status: SosStatus;
  /** UI label for `prepared` (L137) in kk/ru/en. */
  status_label: Record<Lang, string>;
  missing: string[];
  /** Supplied fields that were shortened to fit one SMS (`vehicle`, `description`); never coordinates. */
  truncated: string[];
  checkin_at: IsoDateTime | null;
}
export const SOS_MAX_CHARS = 160;

// Tolerant reader for trips_*.jsonl records (ТЗ L148–L149, example L167–L173). Owner: CORE (S1).
// Never throws: every problem becomes a warning or an InputIssue (path + missing/null/invalid).
// Issues = fields required by trip.schema.json; RISK's mandatory policy (ADR-005) decides the level.
import type {
  FuelStation, NightWindow, Parking, PermitZone, PointInfo, PointType, SacredPoint, Stop, TripDay, TripInput,
  TripWeather, Vehicle, WeatherDay, WeatherOverride, WeatherValues, GeoJsonGeometry, LonLat,
} from '@remiel/contracts';
import { POINT_TYPE_SYNONYMS } from '@remiel/contracts';
import { nano, nanoToDecimalString } from '../num/index.ts';
import { parseIso } from '../time/index.ts';
import {
  type Ctx, type Obj, idString, isObj, issue, newCtx, pick, reportUnknownKeys, toBool, toCount, toDecimal, toJson, warn,
} from './util.ts';

export interface ParsedTrip {
  trip: TripInput;
  warnings: Ctx['warnings'];
  issues: Ctx['issues'];
  defaulted: string[];
}

const K = {
  trip_id: ['trip_id', 'tripId', 'id', 'trip'],
  days: ['days', 'itinerary', 'day_plan', 'schedule'],
  day: ['day', 'day_number', 'n', 'index'],
  nodes: ['nodes', 'points', 'route', 'waypoints', 'stops_required', 'mandatory_nodes'],
  start_at: ['start_at', 'start', 'departure', 'depart_at', 'departure_at', 'start_time', 'startAt'],
  stops: ['stops', 'stopovers', 'breaks', 'rests'],
  night_windows: ['night_windows', 'nightWindows', 'night_window', 'sun_windows', 'sun'],
  point_types: ['point_types', 'pointTypes', 'node_types'],
  points: ['point_info', 'points_info', 'places'],
  parkings: ['parkings', 'parking', 'camps', 'stays', 'campsites', 'overnights', 'camp'],
  weather: ['weather', 'forecast', 'meteo'],
  vehicle: ['vehicle', 'car', 'auto'],
  vehicles: ['vehicles', 'vehicle_count', 'cars', 'n_vehicles', 'num_vehicles', 'vehicles_count'],
  people: ['people', 'persons', 'group_size', 'pax', 'n_people', 'num_people', 'people_count', 'group'],
  water_l: ['water_l', 'water_liters', 'water_litres', 'water', 'water_total_l'],
  fuel_stations: ['fuel_stations', 'available_fuel', 'refuel_nodes', 'fuel_available', 'stations', 'available_fuel_stations', 'fuel_nodes', 'refuel'],
  permit_zones: ['permit_zones', 'permits', 'restricted_zones', 'permit_required_zones', 'zones'],
  sacred_points: ['sacred_points', 'sacred_sites', 'sacred', 'sacred_nodes'],
  drive: ['drive', 'drivetrain', 'drive_type', 'awd'],
  full_range_km: ['full_range_km', 'range_km', 'tank_range_km', 'full_tank_km', 'full_range', 'range'],
  fuel_fraction: ['fuel_fraction', 'fuel_share', 'fuel_level', 'fuel', 'fuel_ratio', 'tank_fraction'],
  fuel_percent: ['fuel_percent', 'fuel_pct', 'fuel_level_percent'],
  temp_c: ['temp_c', 'temperature_c', 'temp', 'temperature', 't_max_c', 'tmax_c', 'temp_max_c'],
  gust_m_s: ['gust_m_s', 'gusts_m_s', 'gust', 'gusts', 'wind_gust_m_s', 'gust_ms', 'wind_gust'],
  rain_72h_mm: ['rain_72h_mm', 'precip_72h_mm', 'precipitation_72h_mm', 'rain_mm', 'rain', 'precip_mm', 'rain72h_mm'],
  node: ['node', 'id', 'node_id', 'at', 'point', 'place', 'where'],
  duration_min: ['duration_min', 'minutes', 'min', 'dwell_min', 'stop_min', 'duration_minutes', 'duration', 'mins'],
  duration_h: ['duration_h', 'hours', 'h', 'duration_hours'],
  sunset_at: ['sunset_at', 'sunset'],
  next_sunrise_at: ['next_sunrise_at', 'next_sunrise', 'sunrise_at', 'sunrise'],
  coords: ['coordinates', 'coords', 'lonlat', 'lon_lat', 'position', 'location', 'geometry'],
  cliff: ['cliff_distance_m', 'distance_to_cliff_m', 'cliff_m', 'dist_to_cliff_m', 'cliff_distance', 'to_cliff_m'],
} as const;

function parseCoords(x: unknown, o?: Obj): LonLat | undefined {
  if (Array.isArray(x) && x.length >= 2 && typeof x[0] === 'number' && typeof x[1] === 'number'
    && Number.isFinite(x[0]) && Number.isFinite(x[1])) return [x[0], x[1]];
  if (isObj(x)) {
    if (x['type'] === 'Point') return parseCoords(x['coordinates']);
    if ('lon' in x && 'lat' in x) return parseCoords([Number(x['lon']), Number(x['lat'])]);
    if ('lng' in x && 'lat' in x) return parseCoords([Number(x['lng']), Number(x['lat'])]);
  }
  if (o && ('lon' in o || 'lng' in o) && 'lat' in o) return parseCoords([Number(o['lon'] ?? o['lng']), Number(o['lat'])]);
  return undefined;
}

function pointType(raw: unknown): { type: PointType | null; raw?: string } {
  if (typeof raw !== 'string') return { type: null };
  const t = POINT_TYPE_SYNONYMS[raw.trim().toLowerCase()];
  return t ? { type: t } : { type: null, raw };
}

function parseDuration(x: unknown): string | null {
  if (typeof x === 'string') {
    const m = /^P(?:T)?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/iu.exec(x.trim());
    if (m && (m[1] || m[2] || m[3])) {
      const h = nano(m[1] ?? '0')!, mi = nano(m[2] ?? '0')!, s = nano(m[3] ?? '0')!;
      return nanoToDecimalString(h * 60 + mi + Math.round(s / 60));
    }
    const hm = /^(\d+):(\d{2})$/u.exec(x.trim());
    if (hm) return String(Number(hm[1]) * 60 + Number(hm[2]));
  }
  return toDecimal(x);
}

function parseStops(ctx: Ctx, x: unknown, path: string): Stop[] {
  const out: Stop[] = [];
  if (!Array.isArray(x)) {
    if (isObj(x)) { // map node → minutes
      for (const [node, v] of Object.entries(x)) {
        const d = parseDuration(v);
        if (d === null) issue(ctx, `${path}.${node}`, 'invalid', `stop duration not parseable`);
        out.push({ node, duration_min: d });
      }
      warn(ctx, 'stops_map', path, 'stops given as {node: minutes} map');
      return out;
    }
    return out;
  }
  x.forEach((s, i) => {
    const p = `${path}[${i}]`;
    const sid = idString(s);
    if (sid !== null) {
      issue(ctx, `${p}.duration_min`, 'missing', 'stop without duration');
      out.push({ node: sid, duration_min: null });
      return;
    }
    if (!isObj(s)) { issue(ctx, p, 'invalid', 'stop is not an object'); return; }
    const used = new Set<string>();
    const n = pick(s, K.node, used);
    const node = idString(n.value);
    if (node === null) { issue(ctx, `${p}.node`, n.found ? 'invalid' : 'missing'); return; }
    let dur: string | null = null;
    const dm = pick(s, K.duration_min, used);
    if (dm.found) {
      dur = parseDuration(dm.value);
      if (dur === null) issue(ctx, `${p}.duration_min`, dm.value === null ? 'null' : 'invalid');
    } else {
      const dh = pick(s, K.duration_h, used);
      if (dh.found) {
        const v = nano(dh.value);
        dur = v === null || v < 0 ? null : nanoToDecimalString(v * 60);
        if (dur === null) issue(ctx, `${p}.duration_min`, 'invalid');
      } else issue(ctx, `${p}.duration_min`, 'missing');
    }
    const st: Stop = { node, duration_min: dur };
    const dd = pick(s, ['day'], used);
    if (dd.found) { const dn = toCount(dd.value, 1); if (dn !== null) st.day = dn; }
    reportUnknownKeys(ctx, s, used, p);
    out.push(st);
  });
  return out;
}

function parseNightWindows(ctx: Ctx, x: unknown, path: string): NightWindow[] {
  const arr = Array.isArray(x) ? x : isObj(x) ? [x] : [];
  if (!Array.isArray(x) && !isObj(x)) { warn(ctx, 'invalid_night_windows', path, 'night_windows ignored (not a list)'); return []; }
  const out: NightWindow[] = [];
  arr.forEach((w, i) => {
    const p = `${path}[${i}]`;
    if (!isObj(w)) { warn(ctx, 'invalid_night_window', p, 'ignored'); return; }
    const used = new Set<string>();
    const node = idString(pick(w, K.node, used).value);
    const ss = pick(w, K.sunset_at, used).value;
    const sr = pick(w, K.next_sunrise_at, used).value;
    if (node === null || !parseIso(ss) || !parseIso(sr)) {
      warn(ctx, 'invalid_night_window', p, 'night window ignored: needs node, sunset_at, next_sunrise_at (ISO)');
      return;
    }
    reportUnknownKeys(ctx, w, used, p);
    out.push({ node, sunset_at: ss as string, next_sunrise_at: sr as string });
  });
  return out;
}

function parsePointsMap(ctx: Ctx, x: unknown, path: string): PointInfo[] {
  const out: PointInfo[] = [];
  if (isObj(x)) {
    for (const k of Object.keys(x).sort()) {
      const { type, raw } = pointType(x[k]);
      if (type === null) warn(ctx, 'unknown_point_type', `${path}.${k}`, `unknown point type ${JSON.stringify(x[k])}`);
      out.push(raw !== undefined ? { node: k, type, type_raw: raw } : { node: k, type });
    }
  } else if (Array.isArray(x)) {
    x.forEach((p, i) => { const pi = pointObj(ctx, p, `${path}[${i}]`); if (pi) out.push(pi); });
  }
  return out;
}

function pointObj(ctx: Ctx, p: unknown, path: string): PointInfo | null {
  if (!isObj(p)) return null;
  const used = new Set<string>();
  const node = idString(pick(p, K.node, used).value);
  if (node === null) { warn(ctx, 'point_without_node', path, 'point ignored'); return null; }
  const t = pick(p, ['type', 'kind', 'point_type', 'category'], used);
  const { type, raw } = pointType(t.value);
  if (t.found && type === null) warn(ctx, 'unknown_point_type', `${path}.type`, `unknown point type ${JSON.stringify(t.value)}`);
  const info: PointInfo = { node, type };
  if (raw !== undefined) info.type_raw = raw;
  const nm = pick(p, ['name', 'title'], used);
  if (typeof nm.value === 'string') info.name = nm.value;
  const pl = pick(p, ['place_id', 'kb_id', 'place'], used);
  const plId = idString(pl.value);
  if (plId !== null) info.place_id = plId;
  const c = pick(p, K.coords, used);
  const co = parseCoords(c.value, p);
  if (co) info.coordinates = co;
  used.add('lat'); used.add('lon'); used.add('lng');
  return info;
}

function parseParkings(ctx: Ctx, x: unknown, path: string, day?: number): Parking[] {
  if (!Array.isArray(x)) {
    if (x !== undefined && x !== null) warn(ctx, 'invalid_parkings', path, 'parkings ignored (not a list)');
    return [];
  }
  const out: Parking[] = [];
  x.forEach((p, i) => {
    const pp = `${path}[${i}]`;
    const sid = idString(p);
    if (sid !== null) { out.push({ id: sid, node: sid, ...(day ? { day } : {}) }); issue(ctx, `${pp}.cliff_distance_m`, 'missing'); return; }
    if (!isObj(p)) { warn(ctx, 'invalid_parking', pp, 'ignored'); return; }
    const used = new Set<string>();
    const node = idString(pick(p, ['node', 'node_id', 'at', 'point'], used).value);
    const idv = idString(pick(p, ['id', 'parking_id', 'camp_id', 'name'], used).value);
    const id = idv ?? node ?? `parking-${day ?? 0}-${i + 1}`;
    if (idv === null) warn(ctx, 'parking_id_defaulted', pp, `parking id defaulted to "${id}"`);
    const pk: Parking = { id };
    if (node !== null) pk.node = node;
    const dd = pick(p, ['day'], used);
    const dn = toCount(dd.value, 1);
    if (dn !== null) pk.day = dn; else if (day) pk.day = day;
    const kind = pick(p, ['kind', 'type'], used).value;
    if (typeof kind === 'string') {
      const k = kind.toLowerCase();
      pk.kind = k.includes('camp') ? 'camp' : k.includes('night') || k.includes('overnight') || k.includes('stay') ? 'overnight' : 'parking';
    }
    const c = pick(p, K.coords, used);
    const co = parseCoords(c.value, p);
    if (co) pk.coordinates = co;
    used.add('lat'); used.add('lon'); used.add('lng');
    const cl = pick(p, K.cliff, used);
    if (cl.found) {
      const d = toDecimal(cl.value);
      pk.cliff_distance_m = d;
      if (d === null) issue(ctx, `${pp}.cliff_distance_m`, cl.value === null ? 'null' : 'invalid');
    } else if (!co) {
      issue(ctx, `${pp}.cliff_distance_m`, 'missing', 'parking has neither cliff distance nor coordinates');
    }
    reportUnknownKeys(ctx, p, used, pp);
    out.push(pk);
  });
  return out;
}

function weatherValues(ctx: Ctx, o: Obj, path: string, used: Set<string>): WeatherValues {
  const w: WeatherValues = {};
  for (const f of ['temp_c', 'gust_m_s', 'rain_72h_mm'] as const) {
    const r = pick(o, K[f], used);
    if (!r.found) continue;
    const d = toDecimal(r.value, f === 'temp_c');
    w[f] = d;
    if (d === null) issue(ctx, `${path}.${f}`, r.value === null ? 'null' : 'invalid');
  }
  return w;
}

function weatherOverrides(ctx: Ctx, x: unknown, path: string, kind: 'segment' | 'edge'): WeatherOverride[] {
  const out: WeatherOverride[] = [];
  const add = (o: Obj, p: string, key?: string) => {
    const used = new Set<string>();
    const ov: WeatherOverride = weatherValues(ctx, o, p, used);
    const seg = idString(pick(o, ['segment', 'segment_id', 'leg', 'id'], used).value) ?? (kind === 'segment' ? key ?? null : null);
    const edge = idString(pick(o, ['edge', 'edge_id'], used).value) ?? (kind === 'edge' ? key ?? null : null);
    const from = idString(pick(o, ['from', 'u', 'start'], used).value);
    const to = idString(pick(o, ['to', 'v', 'end'], used).value);
    if (seg !== null) ov.segment = seg;
    if (edge !== null) ov.edge = edge;
    if (from !== null) ov.from = from;
    if (to !== null) ov.to = to;
    const dd = pick(o, ['day'], used);
    reportUnknownKeys(ctx, o, used, p);
    if (ov.segment === undefined && ov.edge === undefined && (ov.from === undefined || ov.to === undefined)) {
      warn(ctx, 'weather_override_unlocated', p, 'weather override without segment/edge/from+to ignored');
      return;
    }
    if (dd.found) (ov as WeatherOverride & { day?: number }).day = toCount(dd.value, 1) ?? undefined;
    out.push(ov);
  };
  if (Array.isArray(x)) x.forEach((o, i) => { if (isObj(o)) add(o, `${path}[${i}]`); });
  else if (isObj(x)) for (const k of Object.keys(x).sort()) { const o = x[k]; if (isObj(o)) add(o, `${path}.${k}`, k); }
  return out;
}

function parseWeather(ctx: Ctx, x: unknown, path: string): TripWeather | null {
  if (Array.isArray(x)) {
    const days: WeatherDay[] = [];
    x.forEach((d, i) => {
      if (!isObj(d)) return;
      const p = `${path}[${i}]`;
      const used = new Set<string>();
      const dn = toCount(pick(d, ['day'], used).value, 1) ?? i + 1;
      const wd: WeatherDay = { day: dn, ...weatherValues(ctx, d, p, used) };
      const seg = pick(d, ['segments', 'legs'], used);
      const edg = pick(d, ['edges'], used);
      const ovs = [...weatherOverrides(ctx, seg.value, `${p}.segments`, 'segment'), ...weatherOverrides(ctx, edg.value, `${p}.edges`, 'edge')];
      if (ovs.length) wd.segments = ovs;
      reportUnknownKeys(ctx, d, used, p);
      days.push(wd);
    });
    return { days };
  }
  if (!isObj(x)) return null;
  const used = new Set<string>();
  const w: TripWeather = weatherValues(ctx, x, path, used);
  const dd = pick(x, ['days', 'by_day', 'daily'], used);
  if (dd.found) {
    const inner = parseWeather(ctx, Array.isArray(dd.value) ? dd.value
      : isObj(dd.value) ? Object.keys(dd.value).sort().map((k) => ({ day: Number(k), ...(dd.value as Obj)[k] as Obj })) : [], `${path}.days`);
    if (inner?.days) w.days = inner.days;
  }
  const seg = pick(x, ['segments', 'legs', 'by_segment'], used);
  const edg = pick(x, ['edges', 'by_edge'], used);
  const ovs = [...weatherOverrides(ctx, seg.value, `${path}.segments`, 'segment'), ...weatherOverrides(ctx, edg.value, `${path}.edges`, 'edge')];
  if (ovs.length) w.segments = ovs;
  reportUnknownKeys(ctx, x, used, path);
  return w;
}

function parseVehicle(ctx: Ctx, rec: Obj, used: Set<string>): { vehicle: Vehicle | null; countFromArray: number | null } {
  const v = pick(rec, K.vehicle, used);
  let vo: Obj | null = null;
  let countFromArray: number | null = null;
  const vs = pick(rec, ['vehicles'], undefined);
  if (isObj(v.value)) vo = v.value;
  else if (typeof v.value === 'string') vo = { drive: v.value };
  else if (Array.isArray(vs.value) && vs.value.length > 0 && isObj(vs.value[0])) {
    vo = vs.value[0] as Obj; countFromArray = vs.value.length;
    warn(ctx, 'vehicles_array', 'vehicles', 'vehicles given as a list; first vehicle used, count = list length');
  } else if (!v.found) {
    // flat vehicle fields at top level
    const flat = ['drive', 'full_range_km', 'range_km', 'fuel_fraction'].some((k) => k in rec);
    if (flat) { vo = rec; warn(ctx, 'vehicle_flat', 'vehicle', 'vehicle fields read from the top level'); }
  }
  if (!vo) {
    issue(ctx, 'vehicle', v.found && v.value === null ? 'null' : v.found ? 'invalid' : 'missing');
    if (!v.found || v.value === null || !isObj(v.value)) {
      issue(ctx, 'vehicle.drive', 'missing'); issue(ctx, 'vehicle.full_range_km', 'missing'); issue(ctx, 'vehicle.fuel_fraction', 'missing');
    }
    return { vehicle: null, countFromArray };
  }
  const vu = new Set<string>();
  const veh: Vehicle = { drive: null, full_range_km: null, fuel_fraction: null };
  const d = pick(vo, K.drive, vu);
  if (typeof d.value === 'string' && d.value.trim() !== '') veh.drive = d.value.trim();
  else if (d.key === 'awd' && typeof d.value === 'boolean') veh.drive = d.value ? 'AWD' : '2WD';
  else issue(ctx, 'vehicle.drive', !d.found ? 'missing' : d.value === null ? 'null' : 'invalid');
  const r = pick(vo, K.full_range_km, vu);
  veh.full_range_km = r.found ? toDecimal(r.value) : null;
  if (veh.full_range_km === null) issue(ctx, 'vehicle.full_range_km', !r.found ? 'missing' : r.value === null ? 'null' : 'invalid');
  const f = pick(vo, K.fuel_fraction, vu);
  const fp = pick(vo, K.fuel_percent, vu);
  if (f.found) {
    let s = typeof f.value === 'string' && f.value.trim().endsWith('%') ? null : toDecimal(f.value);
    if (typeof f.value === 'string' && f.value.trim().endsWith('%')) {
      const pv = nano(f.value.trim().slice(0, -1));
      s = pv === null ? null : nanoToDecimalString(pv / 100);
      warn(ctx, 'fuel_percent', 'vehicle.fuel_fraction', 'percent converted to fraction');
    } else if (s !== null) {
      const n = nano(s)!;
      if (n > 1_000_000_000 && n <= 100_000_000_000) {
        s = nanoToDecimalString(n / 100);
        warn(ctx, 'fuel_percent', 'vehicle.fuel_fraction', `fuel_fraction ${f.value} > 1 treated as percent`);
      } else if (n > 1_000_000_000) s = null;
    }
    veh.fuel_fraction = s;
    if (s === null) issue(ctx, 'vehicle.fuel_fraction', f.value === null ? 'null' : 'invalid');
  } else if (fp.found) {
    const pv = nano(fp.value);
    veh.fuel_fraction = pv === null || pv < 0 || pv > 100_000_000_000 ? null : nanoToDecimalString(pv / 100);
    if (veh.fuel_fraction === null) issue(ctx, 'vehicle.fuel_fraction', 'invalid');
  } else issue(ctx, 'vehicle.fuel_fraction', 'missing');
  if (vo !== rec) reportUnknownKeys(ctx, vo, vu, 'vehicle');
  else for (const k of vu) used.add(k);
  return { vehicle: veh, countFromArray };
}

function parseStations(ctx: Ctx, x: unknown, path: string): FuelStation[] {
  const out: FuelStation[] = [];
  const arr = Array.isArray(x) ? x : isObj(x) ? Object.keys(x).sort().map((k) => (isObj((x as Obj)[k]) ? { node: k, ...((x as Obj)[k] as Obj) } : { node: k, available: (x as Obj)[k] })) : [];
  if (!Array.isArray(x) && !isObj(x)) { warn(ctx, 'invalid_fuel_stations', path, 'ignored (not a list)'); return out; }
  arr.forEach((s, i) => {
    const p = `${path}[${i}]`;
    const sid = idString(s);
    if (sid !== null) { out.push({ node: sid, available: true }); return; }
    if (!isObj(s)) { warn(ctx, 'invalid_fuel_station', p, 'ignored'); return; }
    const used = new Set<string>();
    const node = idString(pick(s, ['node', 'node_id', 'at', 'id'], used).value);
    if (node === null) { warn(ctx, 'fuel_station_without_node', p, 'ignored'); return; }
    const av = pick(s, ['available', 'is_available', 'open', 'enabled'], used);
    const avb = av.found ? toBool(av.value) : true;
    if (avb === undefined) warn(ctx, 'fuel_available_unparsed', `${p}.available`, 'treated as available');
    const st: FuelStation = { node, available: avb ?? true };
    const nm = pick(s, ['name', 'title'], used); if (typeof nm.value === 'string') st.name = nm.value;
    const pl = idString(pick(s, ['place_id', 'kb_id'], used).value); if (pl !== null) st.place_id = pl;
    reportUnknownKeys(ctx, s, used, p);
    out.push(st);
  });
  return out;
}

function idList(x: unknown): string[] | undefined {
  if (!Array.isArray(x)) return undefined;
  return x.map(idString).filter((s): s is string => s !== null);
}

function parseZones(ctx: Ctx, x: unknown, path: string): PermitZone[] {
  const out: PermitZone[] = [];
  if (!Array.isArray(x)) { warn(ctx, 'invalid_permit_zones', path, 'ignored (not a list)'); return out; }
  x.forEach((z, i) => {
    const p = `${path}[${i}]`;
    const sid = idString(z);
    if (sid !== null) { out.push({ id: sid, nodes: [sid], edges: [sid] }); warn(ctx, 'permit_zone_bare_id', p, `zone "${sid}" matched as node or edge ID`); return; }
    if (!isObj(z)) { warn(ctx, 'invalid_permit_zone', p, 'ignored'); return; }
    const used = new Set<string>();
    const id = idString(pick(z, ['id', 'zone_id', 'name'], used).value) ?? `zone-${i + 1}`;
    const zone: PermitZone = { id };
    const nm = pick(z, ['name', 'title'], used); if (typeof nm.value === 'string') zone.name = nm.value;
    const e = idList(pick(z, ['edges', 'edge_ids'], used).value); if (e) zone.edges = e;
    const n = idList(pick(z, ['nodes', 'node_ids'], used).value); if (n) zone.nodes = n;
    const s = idList(pick(z, ['segments', 'legs'], used).value); if (s) zone.segments = s;
    const g = pick(z, ['polygon', 'geometry', 'area'], used).value;
    if (isObj(g) && (g['type'] === 'Polygon' || g['type'] === 'MultiPolygon')) zone.polygon = toJson(g) as unknown as GeoJsonGeometry;
    const pl = idString(pick(z, ['place_id', 'kb_id'], used).value); if (pl !== null) zone.place_id = pl;
    reportUnknownKeys(ctx, z, used, p);
    if (!zone.edges && !zone.nodes && !zone.segments && !zone.polygon) warn(ctx, 'permit_zone_unlocated', p, `zone "${id}" has no edges/nodes/segments/polygon`);
    out.push(zone);
  });
  return out;
}

function parseSacred(ctx: Ctx, x: unknown, path: string): SacredPoint[] {
  const out: SacredPoint[] = [];
  if (!Array.isArray(x)) { warn(ctx, 'invalid_sacred_points', path, 'ignored (not a list)'); return out; }
  x.forEach((s, i) => {
    const p = `${path}[${i}]`;
    const sid = idString(s);
    if (sid !== null) { out.push({ node: sid }); return; }
    if (!isObj(s)) return;
    const used = new Set<string>();
    const node = idString(pick(s, ['node', 'node_id', 'at', 'id'], used).value);
    if (node === null) { warn(ctx, 'sacred_without_node', p, 'ignored'); return; }
    const sp: SacredPoint = { node };
    const pl = idString(pick(s, ['place_id', 'kb_id', 'place'], used).value); if (pl !== null) sp.place_id = pl;
    const nm = pick(s, ['name', 'title'], used); if (typeof nm.value === 'string') sp.name = nm.value;
    reportUnknownKeys(ctx, s, used, p);
    out.push(sp);
  });
  return out;
}

function parseDay(ctx: Ctx, d: Obj, i: number, tripPoints: PointInfo[]): TripDay {
  const p = `days[${i}]`;
  const used = new Set<string>();
  const dn = pick(d, K.day, used);
  let day = toCount(dn.value, 1);
  if (day === null) { day = i + 1; if (dn.found) warn(ctx, 'day_number_invalid', `${p}.day`, `day number defaulted to ${day}`); }
  const nodesR = pick(d, K.nodes, used);
  const nodes: string[] = [];
  if (Array.isArray(nodesR.value)) {
    nodesR.value.forEach((n, j) => {
      const s = idString(n);
      if (s !== null) { nodes.push(s); return; }
      const pi = pointObj(ctx, n, `${p}.nodes[${j}]`);
      if (pi) { nodes.push(pi.node); tripPoints.push(pi); return; }
      issue(ctx, `${p}.nodes[${j}]`, n === null ? 'null' : 'invalid');
    });
    if (nodes.length === 0) issue(ctx, `${p}.nodes`, 'invalid', 'day has no mandatory nodes');
  } else issue(ctx, `${p}.nodes`, !nodesR.found ? 'missing' : nodesR.value === null ? 'null' : 'invalid');
  const sa = pick(d, K.start_at, used);
  let start_at: string | null = null;
  const pi = parseIso(sa.value);
  if (pi) {
    start_at = sa.value as string;
    if (pi.assumed_offset) warn(ctx, 'offset_assumed', `${p}.start_at`, 'no UTC offset; +05:00 assumed');
  } else issue(ctx, `${p}.start_at`, !sa.found ? 'missing' : sa.value === null ? 'null' : 'invalid');
  const td: TripDay = { day, nodes, start_at };
  const st = pick(d, K.stops, used);
  if (st.found && st.value !== null && (Array.isArray(st.value) || isObj(st.value))) td.stops = parseStops(ctx, st.value, `${p}.stops`);
  else issue(ctx, `${p}.stops`, !st.found ? 'missing' : st.value === null ? 'null' : 'invalid');
  const nw = pick(d, K.night_windows, used);
  if (nw.found && nw.value !== null) td.night_windows = parseNightWindows(ctx, nw.value, `${p}.night_windows`);
  const pt = pick(d, K.point_types, used);
  const pts = pick(d, nodesR.key === 'points' ? K.points : ['points', ...K.points], used);
  const dayPts = [...(pt.found ? parsePointsMap(ctx, pt.value, `${p}.point_types`) : []), ...(pts.found ? parsePointsMap(ctx, pts.value, `${p}.points`) : [])];
  if (dayPts.length) td.points = dayPts;
  const pk = pick(d, K.parkings, used);
  if (pk.found) td.parkings = parseParkings(ctx, pk.value, `${p}.parkings`, day);
  const w = pick(d, K.weather, used);
  if (w.found && isObj(w.value)) {
    const wu = new Set<string>();
    const wv: WeatherValues & { segments?: WeatherOverride[] } = weatherValues(ctx, w.value, `${p}.weather`, wu);
    const seg = pick(w.value, ['segments', 'legs'], wu);
    const edg = pick(w.value, ['edges'], wu);
    const ovs = [...weatherOverrides(ctx, seg.value, `${p}.weather.segments`, 'segment'), ...weatherOverrides(ctx, edg.value, `${p}.weather.edges`, 'edge')];
    if (ovs.length) wv.segments = ovs;
    reportUnknownKeys(ctx, w.value, wu, `${p}.weather`);
    td.weather = wv;
  }
  reportUnknownKeys(ctx, d, used, p);
  return td;
}

/** Parse one trip record (already JSON-decoded). `fallbackId` is used when trip_id is missing. */
export function parseTrip(rec: unknown, fallbackId: string): ParsedTrip {
  const ctx = newCtx();
  if (!isObj(rec)) {
    issue(ctx, '$', 'invalid', 'trip record is not a JSON object');
    return { trip: emptyTrip(fallbackId), warnings: ctx.warnings, issues: ctx.issues, defaulted: [] };
  }
  const used = new Set<string>();
  const idR = pick(rec, K.trip_id, used);
  let trip_id = idString(idR.value);
  if (trip_id === null) { trip_id = fallbackId; issue(ctx, 'trip_id', idR.found ? 'invalid' : 'missing'); }
  const points: PointInfo[] = [];
  const days: TripDay[] = [];
  const dR = pick(rec, K.days, used);
  if (Array.isArray(dR.value) && dR.value.length > 0) {
    dR.value.forEach((d, i) => {
      if (isObj(d)) days.push(parseDay(ctx, d, i, points));
      else issue(ctx, `days[${i}]`, d === null ? 'null' : 'invalid');
    });
  } else if (!dR.found && ('nodes' in rec || 'start_at' in rec)) {
    warn(ctx, 'single_day_flat', 'days', 'no days[]: top-level nodes/start_at read as day 1');
    const flat: Obj = {};
    for (const k of ['nodes', 'start_at', 'stops', 'night_windows', 'parkings']) if (k in rec) { flat[k] = rec[k]; used.add(k); }
    days.push(parseDay(ctx, flat, 0, points));
  } else issue(ctx, 'days', !dR.found ? 'missing' : dR.value === null ? 'null' : 'invalid');
  // duplicate day numbers → renumber by position
  const seen = new Set<number>();
  for (let i = 0; i < days.length; i++) {
    const d = days[i]!;
    if (seen.has(d.day)) { warn(ctx, 'day_number_duplicate', `days[${i}].day`, `duplicate day ${d.day}; renumbered ${i + 1}`); d.day = i + 1; }
    seen.add(d.day);
  }
  // trip-level night windows → copy to each day
  const tnw = pick(rec, K.night_windows, used);
  if (tnw.found && tnw.value !== null) {
    const ws = parseNightWindows(ctx, tnw.value, 'night_windows');
    for (const d of days) d.night_windows = [...(d.night_windows ?? []), ...ws];
  }
  const { vehicle, countFromArray } = parseVehicle(ctx, rec, used);
  const vc = pick(rec, K.vehicles, used);
  let vehicles: number | null = null;
  if (countFromArray !== null) vehicles = countFromArray;
  else if (vc.found) { vehicles = toCount(vc.value, 1); if (vehicles === null) issue(ctx, 'vehicles', vc.value === null ? 'null' : 'invalid'); }
  else issue(ctx, 'vehicles', 'missing');
  const pe = pick(rec, K.people, used);
  let people: number | null = null;
  if (pe.found) { people = toCount(pe.value, 1); if (people === null) issue(ctx, 'people', pe.value === null ? 'null' : 'invalid'); }
  else issue(ctx, 'people', 'missing');
  const wa = pick(rec, K.water_l, used);
  let water_l: string | null = null;
  if (wa.found) { water_l = toDecimal(wa.value); if (water_l === null) issue(ctx, 'water_l', wa.value === null ? 'null' : 'invalid'); }
  else issue(ctx, 'water_l', 'missing');
  const we = pick(rec, K.weather, used);
  let weather: TripWeather | null = null;
  if (we.found && we.value !== null) { weather = parseWeather(ctx, we.value, 'weather'); if (weather === null) issue(ctx, 'weather', 'invalid'); }
  else if (days.some((d) => d.weather)) weather = {};
  else issue(ctx, 'weather', we.found ? 'null' : 'missing');

  const trip: TripInput = { trip_id, days, vehicle, vehicles, people, water_l, weather };
  const pt = pick(rec, K.point_types, used);
  if (pt.found) points.push(...parsePointsMap(ctx, pt.value, 'point_types'));
  const ps = pick(rec, ['points', ...K.points], used);
  if (ps.found) points.push(...parsePointsMap(ctx, ps.value, 'points'));
  if (points.length) trip.points = points;
  const lists: [keyof typeof K, (x: unknown, p: string) => unknown[], 'parkings' | 'fuel_stations' | 'permit_zones' | 'sacred_points'][] = [
    ['parkings', (x, p) => parseParkings(ctx, x, p), 'parkings'],
    ['fuel_stations', (x, p) => parseStations(ctx, x, p), 'fuel_stations'],
    ['permit_zones', (x, p) => parseZones(ctx, x, p), 'permit_zones'],
    ['sacred_points', (x, p) => parseSacred(ctx, x, p), 'sacred_points'],
  ];
  for (const [k, fn, field] of lists) {
    const r = pick(rec, K[k] as readonly string[], used);
    if (r.found && r.value !== null) (trip as unknown as Record<string, unknown>)[field] = fn(r.value, field);
    else if (r.found) { issue(ctx, field, 'null'); } // F-01: explicit null = missing (ADR-005)
    else { (trip as unknown as Record<string, unknown>)[field] = []; ctx.defaulted.push(field); }
  }
  if (!trip.points) ctx.defaulted.push('points');
  const extra = reportUnknownKeys(ctx, rec, used, '');
  if (Object.keys(extra).length) trip.extra = extra;
  return { trip, warnings: ctx.warnings, issues: ctx.issues, defaulted: ctx.defaulted };
}

export function emptyTrip(id: string): TripInput {
  return { trip_id: id, days: [], vehicle: null, vehicles: null, people: null, water_l: null, weather: null };
}

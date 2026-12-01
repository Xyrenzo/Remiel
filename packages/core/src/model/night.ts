// Which arrivals the night rule checks (ТЗ §4.2, §4.5 after_sunset: "место ночёвки или посёлок"; DEF-04), and the
// point whose sunset stands in for a node without coordinates. Shared by the model and the risk engine.
import type { LonLat, PointType } from '@remiel/contracts';

const NIGHT_TYPES: ReadonlySet<PointType> = new Set<PointType>(['overnight', 'settlement', 'camp']);
/** Kinds of place that are neither an overnight stop nor a settlement. Role types (start, finish, waypoint) are not. */
const OTHER_PLACE_TYPES: ReadonlySet<PointType> = new Set<PointType>(['sacred', 'fuel', 'sight']);

export interface NightCheckPoint {
  readonly is_day_start: boolean;
  readonly is_day_end: boolean;
  readonly is_trip_end: boolean;
  readonly has_input_night_window: boolean;
  readonly types: readonly PointType[];
}

/**
 * An overnight stop, a settlement, a camp or a point with an input night window is checked. So is the end of a
 * day, where the group spends the night. The end of the whole trip is checked too, unless the input marks it
 * as another kind of place only (a sight, a sacred site, a fuel station): arriving there is not arriving at an
 * overnight stop or a settlement.
 */
export function nightCheckApplies(point: NightCheckPoint): boolean {
  if (point.is_day_start) return false;
  if (point.has_input_night_window || point.types.some(type => NIGHT_TYPES.has(type))) return true;
  if (!point.is_day_end) return false;
  return !(point.is_trip_end && point.types.some(type => OTHER_PLACE_TYPES.has(type)));
}

/**
 * Centre of the Mangystau region's bounding box (data/geo/region.geojson: 49.808–56.744 E, 41.246–46.520 N).
 * Sunset there differs from any point of the region by less than about 15 minutes.
 */
export const MANGYSTAU_REFERENCE: LonLat = [53.276, 43.883];

/**
 * The point whose sunset and sunrise stand in for a node without coordinates and without input night windows:
 * the mean of the graph's known node coordinates (a jury graph near the trip), else the region's centre.
 */
export function regionalReference(known: Iterable<LonLat | null>): { point: LonLat; basis: 'graph_centroid' | 'region_centre' } {
  let lon = 0;
  let lat = 0;
  let count = 0;
  for (const c of known) {
    if (!c) continue;
    lon += c[0];
    lat += c[1];
    count++;
  }
  return count ? { point: [lon / count, lat / count], basis: 'graph_centroid' } : { point: MANGYSTAU_REFERENCE, basis: 'region_centre' };
}

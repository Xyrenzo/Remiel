import type { K } from '../model/index.ts';
import type { TripEvaluation } from './types.ts';
import { checkedArrivals, knownEdges } from './observations.ts';

/**
 * Input paths behind the values that the 12 rules read and CORE could not compute (unreachable route,
 * unknown surface in the graph, …). Used only when the result is insufficient_data and the trip itself
 * lacks no mandatory value, so that the record still names what is missing (ТЗ L75).
 */
export function unknownPaths(input: TripEvaluation): string[] {
  const paths = new Set<string>();
  const add = (...values: K<unknown>[]) => {
    for (const value of values) if (!value.known) for (const path of value.missing) paths.add(path);
  };
  add(input.edges, input.coverage_gaps, input.fuel.intervals, input.water.per_person_day_l,
    input.vehicle.four_wd, input.vehicle.vehicles);
  for (const day of input.days) {
    add(day.drive_ns);
    for (const leg of day.legs) add(leg.edges);
  }
  for (const edge of knownEdges(input)) {
    add(edge.offroad_any, ...Object.values(edge.flags), edge.weather.temp_c.value,
      edge.weather.gust_m_s.value, edge.weather.rain_72h_mm.value);
  }
  for (const point of checkedArrivals(input)) add(point.arrive, point.night_windows);
  if (input.fuel.intervals.known) {
    for (const interval of input.fuel.intervals.value) add(interval.length_nkm, interval.start_range_nkm);
  }
  if (input.coverage_gaps.known) {
    for (const gap of input.coverage_gaps.value) add(gap.length_nkm, gap.drive_ns);
  }
  for (const parking of input.parkings) add(parking.day, parking.cliff_distance_m);
  return [...paths].sort();
}

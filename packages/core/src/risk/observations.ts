import type { EdgeVisit, K, PointArrival, TripEvaluation } from '../model/index.ts';

export function valueOf<T>(input: K<T>): T | null {
  return input.known ? input.value : null;
}

export function knownEdges(input: TripEvaluation): readonly EdgeVisit[] {
  if (input.edges.known) return input.edges.value;
  return input.days.flatMap(day => day.legs.flatMap(leg => leg.edges.known ? leg.edges.value : []));
}

/** DEF-04: apply the night rule to actual arrivals in the relevant mandatory points. */
export function checkedArrivals(input: TripEvaluation): PointArrival[] {
  return input.days.flatMap(day => day.arrivals.filter(point => !point.is_day_start &&
    (point.is_day_end || point.has_input_night_window || point.types.some(type =>
      type === 'overnight' || type === 'settlement' || type === 'camp'))));
}

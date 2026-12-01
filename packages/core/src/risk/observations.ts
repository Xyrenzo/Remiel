import type { EdgeVisit, K, PointArrival, TripEvaluation } from '../model/index.ts';
import { nightCheckApplies } from '../model/night.ts';

export function valueOf<T>(input: K<T>): T | null {
  return input.known ? input.value : null;
}

export function knownEdges(input: TripEvaluation): readonly EdgeVisit[] {
  if (input.edges.known) return input.edges.value;
  return input.days.flatMap(day => day.legs.flatMap(leg => leg.edges.known ? leg.edges.value : []));
}

/** DEF-04: apply the night rule to actual arrivals at overnight stops and settlements (model/night.ts). */
export function checkedArrivals(input: TripEvaluation): PointArrival[] {
  return input.days.flatMap(day => day.arrivals.filter(nightCheckApplies));
}

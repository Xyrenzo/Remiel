export { kAlternatives, type AlternativeOptions } from './alternatives.ts';
export { createShortestPathBackend, type BackendOptions } from './backend.ts';
export { bmsspDistances } from './bmssp/index.ts';
export type { CoverageLimits } from './connected.ts';
export { route, type AdditiveMode, type EdgeWeather, type RoutingMode, type RoutingOptions } from './modes.ts';
export { createNavigationRouter, type NavigationConfig } from './navigation.ts';
export { fromRoadGraph, GEO_CONFIDENCE_SCORE, routingGeoFromProvenance } from '../graph/road.ts';
export { graphRouter } from './road.ts';
export { reachable, type EdgeInterval, type Reachability, type RouteFix } from './reachable.ts';
export type { DistanceQuery } from './search.ts';
export {
  lexShortest,
  nearestOf,
  type NearestCandidate,
  type NearestResult,
  type Route,
  type ShortestPathBackend,
} from './shortest.ts';

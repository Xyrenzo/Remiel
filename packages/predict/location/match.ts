import type { LocationFix, RouteCoverageEdge } from '@remiel/contracts/predict';
import type { CsrGraph } from '@remiel/core/graph';

const METRES_PER_DEGREE = 6_371_000 * Math.PI / 180;
type Point = readonly number[];

export interface RoadGeometry {
  index: number;
  points: readonly Point[];
  minLat: number;
  maxLat: number;
}

export function roadGeometry(graph: CsrGraph, index: number): RoadGeometry | null {
  const edge = graph.edges[index]!;
  const from = graph.coordinateOf(edge.from);
  const to = graph.coordinateOf(edge.to);
  const points = edge.geometry?.coordinates ?? (from && to ? [from, to] : []);
  return geometryBounds(index, points);
}

function geometryBounds(index: number, points: readonly Point[]): RoadGeometry | null {
  if (!Array.isArray(points) || points.length < 2) return null;
  let minLat = 90;
  let maxLat = -90;
  for (const point of points) {
    if (!Array.isArray(point)) return null;
    const [lon, lat] = point;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) return null;
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return { index, points, minLat, maxLat };
}

export const matchRadiusM = (fix: LocationFix): number => Math.max(50, fix.acc_m);

export function matchProjection(fix: LocationFix) {
  const radius = matchRadiusM(fix);
  const latitudeMargin = radius / METRES_PER_DEGREE;
  const lonScale = METRES_PER_DEGREE * Math.cos(fix.lat * Math.PI / 180);
  const wrap = (degrees: number): number => ((degrees + 540) % 360) - 180;
  return (road: RoadGeometry): { fraction: number; distance: number } | null => {
    if (fix.lat + latitudeMargin < road.minLat || fix.lat - latitudeMargin > road.maxLat) return null;
    let total = 0;
    let distance = Infinity;
    let along = 0;
    for (let i = 1; i < road.points.length; i++) {
      const previous = road.points[i - 1]!;
      const next = road.points[i]!;
      const deltaLon = wrap(next[0]! - previous[0]!);
      const middleLon = wrap(previous[0]! - fix.lon + deltaLon / 2);
      const x = (middleLon - deltaLon / 2) * lonScale;
      const y = (previous[1]! - fix.lat) * METRES_PER_DEGREE;
      const dx = deltaLon * lonScale;
      const dy = (next[1]! - previous[1]!) * METRES_PER_DEGREE;
      const lengthSquared = dx * dx + dy * dy;
      const part = lengthSquared > 0 ? Math.min(1, Math.max(0, -(x * dx + y * dy) / lengthSquared)) : 0;
      const offset = Math.hypot(x + part * dx, y + part * dy);
      const length = Math.sqrt(lengthSquared);
      if (offset < distance) {
        distance = offset;
        along = total + length * part;
      }
      total += length;
    }
    return distance <= radius ? { fraction: total > 0 ? along / total : 0, distance } : null;
  };
}

export interface RouteMatchEdge {
  road: RoadGeometry;
  length: number;
  start: number;
}

export function closestRouteMatch(fix: LocationFix, route: readonly RouteMatchEdge[], previousProgressM = 0) {
  const project = matchProjection(fix);
  let best: { index: number; fraction: number; distance: number; progress: number } | null = null;
  for (const { road, length, start } of route) {
    const match = project(road);
    if (!match) continue;
    const progress = start + length * match.fraction;
    if (best && (match.distance > best.distance || (match.distance === best.distance &&
      Math.abs(progress - previousProgressM) >= Math.abs(best.progress - previousProgressM)))) continue;
    best = { ...match, index: road.index, progress };
  }
  return best;
}

export function coverageRouteProgressM(fix: LocationFix, route: readonly RouteCoverageEdge[], previousProgressM = 0): number | null {
  const geometry: RouteMatchEdge[] = [];
  let start = 0;
  for (const [index, edge] of route.entries()) {
    const road = edge.geometry && geometryBounds(index, edge.geometry);
    if (road) geometry.push({ road, length: edge.length_m, start });
    start += edge.length_m;
  }
  return closestRouteMatch(fix, geometry, previousProgressM)?.progress ?? null;
}

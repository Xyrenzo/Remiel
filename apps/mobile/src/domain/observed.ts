// Applies the phone's signal log to a copy of the road graph (engine worker side). The published graph
// and the competition CLI are untouched; only the app's own assessment sees the observations.
import { applyObservedLayer, buildObservedLayer } from "@remiel/coverage";
import type { SignalSample } from "@remiel/coverage";
import { routing } from "@remiel/core";
import { latestOperator } from "./signal-log.ts";
import type { Region, RegionData } from "./engine.ts";
import type { LonLat } from "./trip.ts";

export interface ObservedFeature {
  type: "Feature";
  properties: { state: "covered" | "no_signal" };
  geometry: { type: "LineString"; coordinates: LonLat[] };
}

export interface ObservedSummary {
  /** Road stretches with a decided observation; both directions of a road count once. */
  covered: number;
  noSignal: number;
  /** Samples matched to a road. */
  used: number;
  total: number;
  operator: string | null;
  lastSeenAt: number | null;
  /** Changes whenever the applied observations change; empty when nothing is applied. */
  key: string;
  features: { type: "FeatureCollection"; features: ObservedFeature[] };
}

export function applyObservations(
  base: Region, samples: readonly SignalSample[], now: number, data: RegionData,
): { region: Region | null; summary: ObservedSummary } {
  const operator = latestOperator(samples);
  const layer = buildObservedLayer(samples, base.graph.edges, { now, ...(operator && { operator }) });
  const graph = applyObservedLayer(base.graph, layer);
  const seen = new Set<string>();
  const features: ObservedFeature[] = [];
  let lastSeenAt: number | null = null;
  for (const edge of layer.edges) {
    if (edge.state === "unknown") continue;
    const geometry = base.graph.edgeById.get(edge.edgeId)?.geometry;
    if (!geometry?.length) continue;
    const coordinates = geometry.map(([lon, lat]): LonLat => [lon, lat]);
    const shape = [JSON.stringify(coordinates), JSON.stringify([...coordinates].reverse())].sort()[0]!;
    lastSeenAt = Math.max(lastSeenAt ?? 0, edge.lastSeenAt);
    if (seen.has(shape)) continue;
    seen.add(shape);
    features.push({ type: "Feature", properties: { state: edge.state }, geometry: { type: "LineString", coordinates } });
  }
  const changed = graph !== base.graph;
  return {
    region: changed ? {
      ...base, graph,
      ...(base.navigation && data.navigation && { navigation: routing.createNavigationRouter(graph, data.navigation) }),
    } : null,
    summary: {
      covered: features.filter(feature => feature.properties.state === "covered").length,
      noSignal: features.filter(feature => feature.properties.state === "no_signal").length,
      used: layer.samples.used, total: samples.length, operator, lastSeenAt,
      key: changed ? String(graph.fingerprint) : "",
      features: { type: "FeatureCollection", features },
    },
  };
}

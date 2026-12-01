import type { Feature, FeatureCollection, LineString, Point, Polygon } from "geojson";
import type { CheckInState } from "./check-in.ts";
import type { LonLat, RouteSegment } from "./trip.ts";

type MapRole = "route" | "risk" | "fuel" | "confirmed" | "predicted";
type MapFeature = Feature<LineString | Point | Polygon, { role: MapRole; label: string; priority?: 1 | 2 | 3 }>;

function validPosition(position: LonLat): boolean {
  return position.length === 2 && Number.isFinite(position[0]) && Math.abs(position[0]) <= 180
    && Number.isFinite(position[1]) && Math.abs(position[1]) <= 90;
}

export function mapOverlays(segments: RouteSegment[], tracking: CheckInState): FeatureCollection<MapFeature["geometry"], MapFeature["properties"]> {
  const features: MapFeature[] = [];
  for (const segment of segments) {
    const coordinates = segment.geometry;
    if (!coordinates || coordinates.length < 2 || !coordinates.every(validPosition)) continue;
    const geometry: LineString = { type: "LineString", coordinates };
    const roles: MapRole[] = [segment.risk ? "risk" : "route"];
    if (segment.fuelGap) roles.push("fuel");
    // The modelled "no signal" stretches are not drawn: the coverage model is a low-confidence estimate that marks
    // most of a route like Aktau → Beket-Ata, so on the map it read as a fact. Measured signal is drawn separately.
    for (const role of roles) features.push({ type: "Feature", properties: { role, label: segment.id }, geometry });
  }
  if (tracking.point && validPosition(tracking.point.position)) {
    features.push({
      type: "Feature", properties: { role: "confirmed", label: tracking.point.at },
      geometry: { type: "Point", coordinates: tracking.point.position },
    });
  }
  // A ranked zone keeps its search priority for the map colours; an unranked one is drawn as priority 3.
  const zoneLines = tracking.zone?.ranked ?? (tracking.zone?.lines ?? []).map(line => ({ line, priority: 3 as const }));
  for (const { line, priority } of zoneLines) {
    if (line.length > 1 && line.every(validPosition)) {
      features.push({
        type: "Feature", properties: { role: "predicted", label: tracking.zone!.computedAt, priority },
        geometry: { type: "LineString", coordinates: line },
      });
    }
  }
  const rings = tracking.zone?.rings;
  if (rings?.length && rings.every(ring => ring.length >= 3 && ring.every(validPosition))) {
    const coordinates = rings.map(ring => {
      const first = ring[0]!;
      const last = ring.at(-1)!;
      return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
    });
    features.push({
      type: "Feature", properties: { role: "predicted", label: tracking.zone!.computedAt },
      geometry: { type: "Polygon", coordinates },
    });
  }
  return { type: "FeatureCollection", features };
}

export const overlayColors = {
  route: "#276457", risk: "#bd3c31", fuel: "#9f5715",
  confirmed: "#1460a7", predicted: "#a94b77",
} as const satisfies Record<MapRole, string>;

/** Search priority colours of the predicted zone (same as the dispatcher page). */
export const ZONE_PRIORITY_COLORS = { 1: "#b3121f", 2: "#e58a00", 3: "#6b7a8f" } as const;

/** Roads measured by this phone; distinct from the dashed modelled gap. */
export const OBSERVED_COLORS = { covered: "#1a8f5a", no_signal: "#8b1e3f" } as const;

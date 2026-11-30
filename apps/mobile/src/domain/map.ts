import type { Feature, FeatureCollection, LineString, Point, Polygon } from "geojson";
import type { CheckInState } from "./check-in.ts";
import type { LonLat, RouteSegment } from "./trip.ts";

type MapRole = "route" | "risk" | "fuel" | "coverage" | "confirmed" | "predicted";
type MapFeature = Feature<LineString | Point | Polygon, { role: MapRole; label: string }>;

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
    if (segment.coverageGap) roles.push("coverage");
    for (const role of roles) features.push({ type: "Feature", properties: { role, label: segment.id }, geometry });
  }
  if (tracking.point && validPosition(tracking.point.position)) {
    features.push({
      type: "Feature", properties: { role: "confirmed", label: tracking.point.at },
      geometry: { type: "Point", coordinates: tracking.point.position },
    });
  }
  for (const line of tracking.zone?.lines ?? []) {
    if (line.length > 1 && line.every(validPosition)) {
      features.push({
        type: "Feature", properties: { role: "predicted", label: tracking.zone!.computedAt },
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
  route: "#276457", risk: "#bd3c31", fuel: "#9f5715", coverage: "#694698",
  confirmed: "#1460a7", predicted: "#a94b77",
} as const satisfies Record<MapRole, string>;

/** Roads measured by this phone; distinct from the dashed modelled gap. */
export const OBSERVED_COLORS = { covered: "#1a8f5a", no_signal: "#8b1e3f" } as const;

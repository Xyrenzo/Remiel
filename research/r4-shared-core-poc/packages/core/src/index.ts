// Pure, deterministic competition logic. No I/O, no DOM, no Node APIs.
export interface Edge { id: string; length_km: number; surface: "asphalt" | "gravel" | "dirt"; }

const SPEED_KMH: Record<Edge["surface"], number> = { asphalt: 60, gravel: 40, dirt: 30 };

export function computeDriveMinutes(edges: readonly Edge[]): number {
  let minutes = 0;
  for (const e of edges) minutes += (e.length_km / SPEED_KMH[e.surface]) * 60;
  return Math.round(minutes * 1000) / 1000;
}

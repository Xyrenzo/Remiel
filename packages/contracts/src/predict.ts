/** Device observation. A matched edge or reachability estimate is never a fix. */
export interface LocationFix {
  kind: 'observed';
  t: number;
  mono_ms: number;
  lat: number;
  lon: number;
  acc_m: number;
  speed_mps: number | null;
  bearing: number | null;
  provider: string;
}

export interface ConfirmedLocationFix {
  fix: LocationFix;
  seq: number;
  received_at_server_ms: number;
}

/** Durations from departure. Only PSP can turn these into server deadlines. */
export interface PredictEtaResult {
  method: 'deterministic' | 'observed_quantiles';
  expected_s: number;
  conservative_s: number;
  deadline_s: number;
  grace_s: number;
  observations?: number;
}

export interface NetworkSample {
  t: number;
  rat: string | null;
  rsrp: number | null;
  rsrq: number | null;
  sinr: number | null;
  rssi: number | null;
  level: number | null;
  /** null means Android did not report validation. */
  validated: boolean | null;
  transport: 'cellular' | 'wifi' | 'other' | 'none' | 'unknown';
}

export interface NetworkProvider {
  getSample(): Promise<NetworkSample | null>;
  subscribe(listener: (sample: NetworkSample) => void): () => void;
}

export type CheckpointReason = 'coverage' | 'weak_signal' | 'falling_signal' | 'sync_failed';

export interface SyncPlan {
  connectivity: 'ONLINE' | 'DEGRADED' | 'OFFLINE';
  ping_period_ms: number;
  sample_period_ms: number;
  checkpoint_reasons: readonly CheckpointReason[];
}

export interface RouteCoverageEdge {
  length_m: number;
  /** Optional order-aligned geometry for progress from observed fixes inside the trip agent. */
  geometry?: readonly (readonly number[])[];
  no_coverage?: {
    value: boolean | null;
    status: 'observed' | 'inferred' | 'unknown';
    source: string | null;
    method?: string | null;
    confidence?: number | null;
  };
}

export interface RouteProgressEstimate {
  kind: 'map_match';
  edge_id: string;
  edge_fraction: number;
  route_progress_m: number;
  distance_from_fix_m: number;
}

export interface ReachabilityZone {
  kind: 'prediction';
  status: 'inferred';
  source: string;
  confidence: null;
  method: 'time_bounded_dijkstra' | 'offgraph_buffer_only';
  generated_at_server_ms: number;
  elapsed_s: number;
  last_confirmed: ConfirmedLocationFix;
  intervals: readonly {
    edge_id: string;
    from_m: number;
    to_m: number;
    on_planned_route: boolean;
  }[];
  offgraph_radius_m: number;
  total_km: number;
  assumptions: {
    vmax_by_surface_kmh: Readonly<Record<string, number>>;
    offroad_speed_kmh: number;
    match_radius_m: number;
    stops: 'ignored';
  };
}

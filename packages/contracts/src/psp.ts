// Owner: S11 PSP. HTTP API only. The client FSM is defined in psp-agent.ts.

export const PSP_POLICY_VERSION = 'psp-simulator-v1';
export const PSP_DEFAULT_GRACE_S = 3_600;
export const PSP_MIN_GRACE_S = 2_700;
export const PSP_MAX_GRACE_S = 3_600;
export const PSP_MAX_INITIAL_ETA_S = 7 * 24 * 3_600;
export const PSP_MAX_EXTENSION_S = 12 * 3_600;
export const PSP_MAX_BATCH_SIZE = 100;
/** Upper bound on `PspPredictedZone.intervals`; totals still describe the whole zone. */
export const PSP_MAX_ZONE_INTERVALS = 2_000;
export const PSP_POLICY_FIELDS = ['route', 'fixes', 'battery', 'telemetry_summary'] as const;

export type PspTripState =
  | 'ARMED' | 'TRACKING' | 'OVERDUE' | 'ALERT_ACTIVE' | 'RECOVERY_PENDING'
  | 'SAFE_CONFIRMED' | 'COMPLETED' | 'CANCELLED';

export type PspAlertState = 'RAISED' | 'NOTIFIED' | 'OPERATOR_ACK' | 'CLOSED_SAFE' | 'CLOSED_OPERATOR';

export interface PspCoordinates {
  lat: number;
  lon: number;
}

export interface PspPlan {
  synthetic: boolean;
  edge_ids: string[];
  path?: PspCoordinates[];
}

export interface PspPolicy {
  policy_version: typeof PSP_POLICY_VERSION;
  simulator_only: true;
  fields: typeof PSP_POLICY_FIELDS;
  completed_retention_s: number;
  alert_retention_s: number;
  default_grace_s: number;
  min_grace_s: number;
  max_grace_s: number;
}

export interface PspConsent {
  accepted: true;
  policy_version: typeof PSP_POLICY_VERSION;
  completed_retention_s: number;
  alert_retention_s: number;
}

/** POST /trips. Retain the exact payload privately until registration is ACKed. */
export interface PspRegisterRequest {
  trip_id: string;
  /** 32 cryptographically random bytes as lowercase hex, generated once per trip. */
  registration_nonce: string;
  plan: PspPlan;
  /** Seconds until check-in, applied to the initial server receipt time. */
  eta_offset_s: number;
  grace_s?: number;
  /** Lowercase SHA-256 hex of UTF-8 "remiel-psp-pin-v1:<trip_id>:<pin>". PIN is 4–8 ASCII digits. */
  pin_hash: string;
  /** One to five simulator aliases of the form "test:<alias>". */
  contacts: string[];
  consent: PspConsent;
}

/** All absolute timestamps use Unix epoch milliseconds. */
export interface PspDeadline {
  registered_at_ms: number;
  check_in_at_ms: number;
  alert_at_ms: number;
  grace_s: number;
  deadline_revision: number;
}

export interface PspTripStatus extends PspDeadline {
  trip_id: string;
  state: PspTripState;
  server_now_ms: number;
  alert_id: string | null;
  /** Always sent by the current server. Absent only in ACKs persisted by an older one. */
  alert_state?: PspAlertState | null;
  operator_close_reason?: string | null;
}

/**
 * GET /trips/:id. The observed last position and the inferred search zone are separate fields:
 * never draw or describe the zone as the traveller's position.
 */
export interface PspTripView extends PspTripStatus {
  last_confirmed_fix: PspLastConfirmedFix | null;
  /** Present only while the server holds an alert for this trip. */
  predicted_zone: PspPredictedZone | null;
  zone_unavailable: PspZoneUnavailable | null;
}

export interface PspRegisterAck extends PspTripStatus {
  ack: 'registered';
  token: string;
}

export interface PspFix extends PspCoordinates {
  accuracy_m: number;
  speed_kmh?: number;
  heading_deg?: number;
}

export interface PspTelemetrySummary {
  fuel_pct?: number;
  range_km?: number;
  coolant_c?: number;
}

export interface PspPing {
  /** Positive per-trip sequence, allocated durably by the client before enqueueing. */
  seq: number;
  device_time_ms: number;
  fix?: PspFix;
  battery_pct?: number;
  route_progress_m?: number;
  expected_offset_s?: number;
  check_in_offset_s?: number;
  telemetry_summary?: PspTelemetrySummary;
  checkpoint?: boolean;
}

/** POST /trips/:id/pings, authenticated with the trip bearer token. */
export interface PspPingBatchRequest {
  trip_id: string;
  pings: PspPing[];
}

export interface PspPingBatchAck extends PspTripStatus {
  ack: 'pings';
  /** Largest contiguous received sequence starting at 1 (0 if sequence 1 is absent). */
  acked_up_to: number;
  /** Entries are in request order. Remove these sequences from the outbox, including above gaps. */
  results: { seq: number; status: 'accepted' | 'duplicate' }[];
}

export interface PspCommandRequest {
  /** UUID. Retry the same command with this ID after an ambiguous transport failure. */
  request_id: string;
}

/** POST /trips/:id/extend. Supports moving check-in earlier or later before alert. */
export interface PspExtendRequest extends PspCommandRequest {
  /** Absolute offset in seconds from registered_at_ms in the registration ACK. */
  eta_offset_s: number;
  /** Revision from the last authoritative ACK or trip status. */
  expected_revision: number;
}

export interface PspSafeRequest extends PspCommandRequest {
  pin: string;
}

export interface PspOperatorCloseRequest extends PspCommandRequest {
  reason: string;
}

export type PspCommand = 'extend' | 'arrived' | 'safe' | 'cancel' | 'manual_sos' | 'need_help'
  | 'operator_ack' | 'operator_close';

export interface PspCommandAck extends PspTripStatus {
  ack: PspCommand;
  request_id: string;
}

export interface PspLastConfirmedFix extends PspFix {
  source: 'device_gps';
  status: 'observed';
  seq: number;
  device_time_ms: number;
  received_at_ms: number;
}

/**
 * Search priority of a reachable road stretch: 1 = the planned route ahead of the last confirmed fix,
 * 2 = within `detour_limit_min` of driving off that route, 3 = anything else reachable in the elapsed time.
 */
export type PspZonePriority = 1 | 2 | 3;

export interface PspZoneInterval {
  edge_id: string;
  from_m: number;
  to_m: number;
  on_planned_route: boolean;
  /** Absent in zones stored before 2026-12-01. */
  priority?: PspZonePriority;
  /** Earliest possible arrival at the start of the stretch, minutes after the fix (upper-bound speeds). */
  reach_min?: number;
}

/** How the zone is ranked for a search: where to look first. */
export interface PspZoneRanking {
  method: 'route_ahead_then_detour';
  detour_limit_min: number;
  /** Road length per priority over the whole zone (not only the listed intervals). */
  km_by_priority: { '1': number; '2': number; '3': number };
  /** Milliseconds the server spent computing the zone. */
  compute_ms: number;
}

/** GeoJSON for the dispatcher map. The fix is an observation; the zone and the plan are drawn separately. */
export type PspZoneMapFeature =
  /** The whole zone (not only the listed intervals), one multi-line per priority; `km` counts each road once. */
  | { type: 'Feature'; geometry: { type: 'MultiLineString'; coordinates: [number, number][][] };
      properties: { role: 'zone'; priority: PspZonePriority; km: number } }
  /** The planned route, `passed` before the road of the last fix and `ahead` from it (all `ahead` without a fix). */
  | { type: 'Feature'; geometry: { type: 'LineString'; coordinates: [number, number][] };
      properties: { role: 'plan'; part: 'passed' | 'ahead' } }
  | { type: 'Feature'; geometry: { type: 'Point'; coordinates: [number, number] };
      properties: { role: 'plan_end'; end: 'start' | 'finish' } }
  | { type: 'Feature'; geometry: { type: 'Point'; coordinates: [number, number] };
      properties: { role: 'fix'; accuracy_m: number; received_at_ms: number } };

export interface PspZoneMap {
  type: 'FeatureCollection';
  /** [west, south, east, north] over every feature, or null when there is nothing to draw. */
  bbox: [number, number, number, number] | null;
  generated_at_ms: number | null;
  /** Time from the fix to the zone's computation: how long the traveller could have driven. */
  elapsed_s: number | null;
  synthetic: boolean;
  features: PspZoneMapFeature[];
}

export interface PspPredictedZone {
  source: string;
  method: 'time_bounded_dijkstra' | 'synthetic_reachability';
  status: 'inferred';
  confidence: null;
  generated_at_ms: number;
  elapsed_s: number;
  assumptions: {
    vmax_by_surface_kmh: Record<string, number>;
    v_offroad_kmh: number;
    stops: 'ignored_upper_bound';
  };
  intervals: PspZoneInterval[];
  /** When truncated, `intervals` holds the planned route and the soonest-reached part only. */
  intervals_total?: number;
  intervals_truncated?: boolean;
  offgraph_radius_m: number;
  total_km: number;
  synthetic: boolean;
  /** Absent in zones stored before 2026-12-01. */
  ranking?: PspZoneRanking;
}

export type PspZoneUnavailable = 'no_confirmed_fix' | 'graph_unavailable'
  | 'fix_outside_graph' | 'reachability_failed' | 'retention_expired';

export interface PspAlert {
  alert_id: string;
  trip_id: string;
  trip_state: PspTripState;
  state: PspAlertState;
  kind: 'deadline' | 'manual';
  confirmed: boolean;
  late_evaluated: boolean;
  raised_at_ms: number;
  last_contact_at_ms: number | null;
  last_confirmed_fix: PspLastConfirmedFix | null;
  predicted_zone: PspPredictedZone | null;
  zone_unavailable: PspZoneUnavailable | null;
  plan: PspPlan | null;
  closed_at_ms: number | null;
  operator_close_reason: string | null;
}

export type PspNotificationKind = 'alert_raised' | 'connection_restored' | 'help_confirmed'
  | 'closed_safe' | 'closed_operator';

/** All deliveries are recorded locally. Recipient IDs never resolve to external destinations. */
export interface PspSimulatedDelivery {
  alert_id: string;
  recipient: string;
  kind: PspNotificationKind;
  delivered_at_ms: number;
  channel: 'simulator';
  alert: PspAlert;
}

export interface PspDispatcherFeed {
  server_now_ms: number;
  simulator_only: true;
  alerts: PspAlert[];
  deliveries: PspSimulatedDelivery[];
}

export type PspErrorCode =
  | 'invalid_request' | 'unauthorized' | 'forbidden' | 'not_found' | 'payload_too_large'
  | 'unsupported_media_type' | 'idempotency_conflict' | 'consent_policy_changed'
  | 'deadline_in_past' | 'deadline_revision_conflict' | 'extension_limit'
  | 'invalid_state' | 'invalid_pin' | 'pin_rate_limited' | 'service_unavailable' | 'internal_error';

export interface PspErrorResponse {
  error: {
    code: PspErrorCode;
    message: string;
    trip?: PspTripStatus;
    retry_after_s?: number;
  };
}

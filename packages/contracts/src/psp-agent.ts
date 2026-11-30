import type { CheckpointReason, LocationFix, NetworkSample, PredictEtaResult, RouteCoverageEdge, SyncPlan } from './predict.ts';

export type TripState =
  | 'DRAFT' | 'REGISTRATION_PENDING' | 'ARMED' | 'TRACKING' | 'OVERDUE'
  | 'ALERT_ACTIVE' | 'RECOVERY_PENDING' | 'SAFE_CONFIRMED' | 'COMPLETED' | 'CANCELLED';
export type ConnectivityState = SyncPlan['connectivity'];
export type AlertState = 'NONE' | 'RAISED' | 'NOTIFIED' | 'OPERATOR_ACK' | 'CLOSED_SAFE' | 'CLOSED_OPERATOR';
export type PspControlKind = 'extend' | 'arrived' | 'cancel' | 'manual_sos' | 'safe_confirm' | 'need_help';

export interface AgentClock {
  wall_ms: number;
  mono_ms: number;
}

export interface AgentTripPlan {
  /** Client-generated UUID, used as the registration idempotency key. */
  trip_id: string;
  registration_nonce: string;
  route_edge_ids: readonly string[];
  synthetic: boolean;
  path?: readonly { lat: number; lon: number }[];
  /** Coverage provenance and distances for the ordered route edges, retained only on-device. */
  coverage_route?: readonly RouteCoverageEdge[];
  eta: PredictEtaResult;
  consent: {
    accepted: true;
    policy_version: 'psp-simulator-v1';
    completed_retention_s: number;
    alert_retention_s: number;
  };
  /** One to five PSP simulator aliases beginning with "test:". */
  contacts: readonly string[];
  pin_hash: string;
}

export interface AgentDeadline {
  registered_at_server_ms: number;
  conservative_at_server_ms: number;
  alert_at_server_ms: number;
  grace_s: number;
  revision: number;
}

export interface AckedAgentPlan {
  trip_id: string;
  route_edge_ids: readonly string[];
  coverage_route?: readonly RouteCoverageEdge[];
  expected_offset_s: number;
  eta_offset_s: number;
  grace_s: number;
  deadline: AgentDeadline;
}

/** Normalized server phase. Only the HTTP adapter may construct one. */
export interface AgentServerSnapshot {
  trip: Exclude<TripState, 'DRAFT' | 'REGISTRATION_PENDING'>;
  alert?: AlertState;
  alert_id?: string;
  closure?: { kind: 'safe_confirm' } | { kind: 'operator_close'; reason: string };
}

export interface AgentObdSummary {
  speed_kmh?: number;
  fuel_pct?: number;
  coolant_c?: number;
  supply_v?: number;
}

export type AgentUserCommand =
  | { kind: 'activate'; plan: AgentTripPlan; grace_s?: number }
  | { kind: 'abort' }
  | { kind: 'extend'; eta_offset_s: number }
  | { kind: 'safe_confirm'; pin: string }
  | { kind: Exclude<PspControlKind, 'extend' | 'safe_confirm'> }
  | { kind: 'offline_sos' | 'retry_sync' };

export type AgentInput =
  | { kind: 'tick' }
  | { kind: 'gnss'; fix: LocationFix; route_progress_m?: number; distance_to_no_coverage_m?: number | null }
  | { kind: 'net'; s: NetworkSample }
  | { kind: 'obd'; summary: AgentObdSummary }
  | { kind: 'battery'; pct: number | null }
  | { kind: 'sync_result'; r: AgentSyncResult }
  | { kind: 'user'; cmd: AgentUserCommand }
  | { kind: 'restored' };

export type AgentControl =
  | { kind: 'extend'; eta_offset_s: number; expected_revision: number }
  | { kind: 'safe_confirm'; pin: string }
  | { kind: Exclude<PspControlKind, 'extend' | 'safe_confirm'> };

export type AgentOutboxItem =
  | { kind: 'register'; trip_id: string; plan: AgentTripPlan; grace_s: number }
  | { kind: 'control'; trip_id: string; control_id: number; request_uuid: string; command: AgentControl }
  | {
    kind: 'ping' | 'checkpoint';
    trip_id: string;
    seq: number;
    t: number;
    fix: LocationFix | null;
    route_progress_m: number | null;
    expected_offset_s: number;
    check_in_offset_s: number;
    battery_pct: number | null;
    obd: AgentObdSummary | null;
    checkpoint_reasons: readonly CheckpointReason[];
  };

export type AgentRequest =
  | { kind: 'register' }
  | { kind: 'status' }
  | { kind: 'control'; control_id: number }
  | { kind: 'pings'; after_seq: number; up_to_seq: number; max_batch: number };

export type AgentOutboxAck =
  | { kind: 'register' }
  | { kind: 'control'; control_id: number }
  | { kind: 'pings'; acked_up_to: number; acked_seqs: readonly number[] };

export type AgentSyncResult = { request_id: number; trip_id: string } & (
  | { kind: 'registered'; token: string; deadline: AgentDeadline; snapshot?: AgentServerSnapshot }
  | { kind: 'pings_acked'; acked_up_to: number; acked_seqs: readonly number[]; snapshot?: AgentServerSnapshot }
  | { kind: 'status'; snapshot: AgentServerSnapshot; deadline: AgentDeadline }
  | { kind: 'control_acked'; snapshot: AgentServerSnapshot; deadline?: AgentDeadline }
  | {
    kind: 'failed'; code: string; retryable: boolean; server_reached?: boolean;
    retry_after_ms?: number; registration_rejected?: boolean;
    snapshot?: AgentServerSnapshot;
  }
);

export interface AgentNetworkHistory {
  /** EWMA in tenths of the reported unit, with null for unavailable metrics. */
  rsrp_x10: number | null;
  rsrq_x10: number | null;
  sinr_x10: number | null;
  rsrp_points: readonly (readonly [mono_ms: number, rsrp_x10: number])[];
  sampled_at_mono_ms: number | null;
}

export interface AgentState {
  version: 1;
  trip: TripState;
  connectivity: ConnectivityState;
  alert: AlertState;
  alert_id: string | null;
  trip_id: string | null;
  token: string | null;
  requested_plan: Omit<AckedAgentPlan, 'deadline'> | null;
  last_acked_plan: AckedAgentPlan | null;
  abort_requested: boolean;
  registration_attempted: boolean;
  sync_plan: SyncPlan;
  network: NetworkSample | null;
  history: AgentNetworkHistory;
  last_fix: LocationFix | null;
  queued_fix_mono_ms: number | null;
  route_progress_m: number | null;
  distance_to_no_coverage_m: number | null;
  battery_pct: number | null;
  obd: AgentObdSummary | null;
  seq: number;
  acked_up_to: number;
  acked_above: readonly number[];
  next_request_id: number;
  next_control_id: number;
  pending_control: { id: number; kind: PspControlKind } | null;
  in_flight: { id: number; request: AgentRequest; expires_mono_ms: number } | null;
  failures: number;
  /** Counts retryable HTTP and transport errors. Optional for version 1 checkpoints written before this field. */
  retry_attempts?: number;
  sync_blocked: boolean;
  status_required: boolean;
  retry_at_mono_ms: number;
  next_ping_mono_ms: number;
  checkpoint_queued: boolean;
}

export type AgentEffect =
  | { kind: 'state.save'; event: AgentInput['kind']; at_wall_ms: number }
  | { kind: 'outbox.enqueue'; item: AgentOutboxItem }
  | { kind: 'outbox.ack'; trip_id: string; target: AgentOutboxAck }
  | { kind: 'http.send'; request_id: number; trip_id: string; token: string | null; request: AgentRequest }
  | { kind: 'notify'; id: string; code: 'registration_pending' | 'registration_failed' | 'control_failed' | 'recovery_pending' | 'sync_failed'; detail?: string }
  | { kind: 'alarm.set'; id: 'psp.tick'; in_ms: number }
  | { kind: 'sos.offline' }
  | { kind: 'log'; code: string };

export interface AgentResult {
  state: AgentState;
  effects: readonly AgentEffect[];
}

/**
 * A single serialized writer calls this pure function. Commit result.state,
 * the state.save journal metadata and all outbox mutations in one transaction
 * before dispatching any HTTP, notifications, SOS handoff or alarms. A failed
 * commit must leave the previous state visible. Dispatch a response only with
 * the IDs from its http.send effect. See the client for recovery semantics.
 */
export type AgentStep = (state: AgentState, input: AgentInput, now: AgentClock) => AgentResult;

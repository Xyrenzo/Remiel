import type {
  AgentClock, AgentControl, AgentEffect, AgentInput, AgentRequest, AgentState, AgentStep,
  AgentSyncResult, AgentTripPlan, AgentUserCommand,
} from '@remiel/contracts/psp-agent';
import { PSP_DEFAULT_GRACE_S, PSP_MAX_BATCH_SIZE, PSP_MAX_GRACE_S, PSP_MAX_INITIAL_ETA_S, PSP_MIN_GRACE_S } from '@remiel/contracts/psp';
import { validCoordinates, validLocationFix } from '../location/fix.ts';
import { coverageRouteProgressM } from '../location/match.ts';
import { distanceToNoCoverageM, emptyNetworkHistory, normalizeNetworkSample, planNetworkSync, updateNetworkHistory } from '../network/policy.ts';
import { retryDelayMs } from './retry.ts';
import { alertIsOpen, applyDeadline, applySnapshot, validDeadline } from './server-state.ts';

export { preparePspRequest, decodePspResponse } from '../psp-client/wire.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX_32 = /^[0-9a-f]{64}$/;
const HTTP_TIMEOUT_MS = 30_000;

export function initialAgentState(): AgentState {
  const history = emptyNetworkHistory();
  return {
    version: 1, trip: 'DRAFT', connectivity: 'ONLINE', alert: 'NONE', alert_id: null, trip_id: null, token: null,
    requested_plan: null, last_acked_plan: null, abort_requested: false, registration_attempted: false,
    sync_plan: planNetworkSync(null, history, 0, null, 0), network: null, history, last_fix: null, queued_fix_mono_ms: null,
    route_progress_m: null, distance_to_no_coverage_m: null, battery_pct: null, obd: null,
    seq: 0, acked_up_to: 0, acked_above: [], next_request_id: 1, next_control_id: 1,
    pending_control: null, in_flight: null, failures: 0, retry_attempts: 0, sync_blocked: false, status_required: false,
    retry_at_mono_ms: 0, next_ping_mono_ms: 0, checkpoint_queued: false,
  };
}

function terminal(state: AgentState): boolean {
  return state.trip === 'COMPLETED' || state.trip === 'CANCELLED';
}

function wantsPings(state: AgentState): boolean {
  return !!state.last_acked_plan && !terminal(state) && state.trip !== 'SAFE_CONFIRMED' &&
    !state.abort_requested && state.pending_control?.kind !== 'cancel';
}

function hasBacklog(state: AgentState): boolean {
  return state.seq > state.acked_up_to + state.acked_above.length;
}

function validPlan(plan: AgentTripPlan, grace: number): boolean {
  return UUID.test(plan.trip_id) && HEX_32.test(plan.registration_nonce) && HEX_32.test(plan.pin_hash) &&
    (plan.route_edge_ids.length > 0 || !!plan.path) &&
    plan.route_edge_ids.length <= 4_000 && plan.route_edge_ids.every(id => /^[\p{L}\p{N}_.:/-]{1,128}$/u.test(id)) &&
    (!plan.coverage_route || (plan.coverage_route.length === plan.route_edge_ids.length &&
      plan.coverage_route.every(edge => Number.isFinite(edge.length_m) && edge.length_m >= 0))) &&
    (!plan.path || (plan.path.length >= 2 && plan.path.length <= 4_000 &&
      plan.path.every(point => validCoordinates(point.lat, point.lon)))) &&
    typeof plan.synthetic === 'boolean' &&
    plan.contacts.length > 0 && plan.contacts.length <= 5 &&
    new Set(plan.contacts).size === plan.contacts.length &&
    plan.contacts.every(contact => /^test:[a-z][a-z0-9_-]{0,31}$/.test(contact)) &&
    plan.consent.accepted === true && plan.consent.policy_version === 'psp-simulator-v1' &&
    Number.isSafeInteger(plan.consent.completed_retention_s) && plan.consent.completed_retention_s > 0 &&
    Number.isSafeInteger(plan.consent.alert_retention_s) && plan.consent.alert_retention_s > 0 &&
    Number.isSafeInteger(plan.eta.expected_s) && plan.eta.expected_s > 0 &&
    Number.isSafeInteger(plan.eta.conservative_s) && plan.eta.conservative_s >= plan.eta.expected_s &&
    plan.eta.conservative_s <= PSP_MAX_INITIAL_ETA_S &&
    Number.isSafeInteger(grace) && grace >= PSP_MIN_GRACE_S && grace <= PSP_MAX_GRACE_S;
}

function queueControl(state: AgentState, command: AgentControl, effects: AgentEffect[]): void {
  const id = state.next_control_id++;
  const tripId = state.trip_id!;
  state.pending_control = { id, kind: command.kind };
  // The server scopes idempotency to a trip. The sequence makes the UUID stable across retries.
  const requestUuid = tripId.slice(0, 24) + id.toString(16).padStart(12, '0');
  effects.push({ kind: 'outbox.enqueue', item: {
    kind: 'control', trip_id: tripId, control_id: id, command, request_uuid: requestUuid,
  } });
}

function reset(state: AgentState): void {
  const { next_request_id, next_control_id } = state;
  Object.assign(state, initialAgentState(), { next_request_id, next_control_id });
}

function handleUser(state: AgentState, cmd: AgentUserCommand, effects: AgentEffect[]): void {
  if (cmd.kind === 'activate') {
    if (state.trip !== 'DRAFT' && !(terminal(state) && !hasBacklog(state))) return;
    const { plan } = cmd;
    const grace = cmd.grace_s ?? plan.eta.grace_s ?? PSP_DEFAULT_GRACE_S;
    if (!validPlan(plan, grace) || plan.trip_id === state.trip_id) {
      effects.push({ kind: 'notify', id: `${plan.trip_id}:registration_failed`, code: 'registration_failed', detail: 'invalid_plan' });
      return;
    }
    const { network, history } = state;
    reset(state);
    state.network = network;
    state.history = history;
    state.trip = 'REGISTRATION_PENDING';
    state.trip_id = plan.trip_id;
    state.requested_plan = {
      trip_id: plan.trip_id, route_edge_ids: plan.route_edge_ids, expected_offset_s: plan.eta.expected_s,
      eta_offset_s: plan.eta.conservative_s, grace_s: grace,
      ...(plan.coverage_route ? { coverage_route: plan.coverage_route } : {}),
    };
    effects.push(
      { kind: 'outbox.enqueue', item: { kind: 'register', trip_id: plan.trip_id, plan, grace_s: grace } },
      { kind: 'notify', id: `${plan.trip_id}:pending`, code: 'registration_pending' },
    );
    return;
  }
  if (cmd.kind === 'offline_sos') {
    effects.push({ kind: 'sos.offline' });
    return;
  }
  if (cmd.kind === 'retry_sync') {
    state.sync_blocked = false;
    state.retry_at_mono_ms = 0;
    return;
  }
  if (cmd.kind === 'abort' && state.trip === 'REGISTRATION_PENDING') {
    if (state.registration_attempted) {
      // The server might already hold an armed trip whose first ACK was lost.
      state.abort_requested = true;
    } else {
      effects.push({ kind: 'outbox.ack', trip_id: state.trip_id!, target: { kind: 'register' } });
      reset(state);
    }
    return;
  }
  const plan = state.last_acked_plan;
  if (!plan || state.pending_control || state.status_required || state.abort_requested) return;
  const beforeAlert = state.trip === 'ARMED' || state.trip === 'TRACKING' || state.trip === 'OVERDUE';
  if (cmd.kind === 'extend' && beforeAlert && Number.isSafeInteger(cmd.eta_offset_s) && cmd.eta_offset_s > 0) {
    queueControl(state, { ...cmd, expected_revision: plan.deadline.revision }, effects);
  } else if (cmd.kind === 'safe_confirm' && state.trip === 'RECOVERY_PENDING' && /^[0-9]{4,8}$/.test(cmd.pin)) {
    queueControl(state, cmd, effects);
  } else if (
    (cmd.kind === 'need_help' && state.trip === 'RECOVERY_PENDING') ||
    (cmd.kind === 'cancel' && (state.trip === 'ARMED' || state.trip === 'TRACKING')) ||
    ((cmd.kind === 'arrived' || cmd.kind === 'manual_sos') && beforeAlert)
  ) {
    queueControl(state, cmd, effects);
  }
}

function requestFailed(
  state: AgentState, request: AgentRequest, failure: Extract<AgentSyncResult, { kind: 'failed' }>,
  now: AgentClock, effects: AgentEffect[],
): void {
  const tripId = state.trip_id!;
  state.in_flight = null;
  if (state.token && failure.snapshot) applySnapshot(state, failure.snapshot, effects);
  const previousAttempts = state.retry_attempts ?? state.failures;
  state.failures = failure.server_reached ? 0 : Math.min(state.failures + 1, 255);
  if (failure.retryable) {
    state.retry_attempts = Math.min(previousAttempts + 1, 255);
    state.retry_at_mono_ms = now.mono_ms + Math.max(
      retryDelayMs(tripId, state.retry_attempts), failure.retry_after_ms ?? 0,
    );
    return;
  }
  state.retry_attempts = 0;
  state.retry_at_mono_ms = 0;
  if (request.kind === 'control') {
    state.pending_control = null;
    state.status_required = failure.code === 'deadline_revision_conflict';
    effects.push(
      { kind: 'outbox.ack', trip_id: tripId, target: request },
      { kind: 'notify', id: `${tripId}:control:${request.control_id}:failed`, code: 'control_failed', detail: failure.code },
    );
    if (state.abort_requested) state.abort_requested = false;
  } else if (request.kind === 'register' && failure.registration_rejected) {
    effects.push(
      { kind: 'outbox.ack', trip_id: tripId, target: request },
      { kind: 'notify', id: `${tripId}:registration_failed`, code: 'registration_failed', detail: failure.code },
    );
    reset(state);
  } else {
    state.sync_blocked = true;
    effects.push({
      kind: 'notify', id: `${tripId}:sync_failed`,
      code: request.kind === 'register' ? 'registration_failed' : 'sync_failed', detail: failure.code,
    });
  }
}

function acknowledgePings(
  state: AgentState, request: Extract<AgentRequest, { kind: 'pings' }>,
  ack: Extract<AgentSyncResult, { kind: 'pings_acked' }>, effects: AgentEffect[],
): boolean {
  if (!Number.isSafeInteger(ack.acked_up_to) || ack.acked_up_to < state.acked_up_to ||
    ack.acked_up_to > request.up_to_seq || !ack.acked_seqs.length ||
    ack.acked_seqs.length > request.max_batch ||
    ack.acked_seqs.some(seq => !Number.isSafeInteger(seq) || seq <= request.after_seq || seq > request.up_to_seq)) {
    return false;
  }
  const sparse = new Set([...state.acked_above, ...ack.acked_seqs]);
  let frontier = ack.acked_up_to;
  while (sparse.has(frontier + 1)) frontier++;
  state.acked_up_to = frontier;
  state.acked_above = [...sparse].filter(seq => seq > frontier).sort((a, b) => a - b);
  effects.push({ kind: 'outbox.ack', trip_id: ack.trip_id, target: {
    kind: 'pings', acked_up_to: frontier, acked_seqs: ack.acked_seqs,
  } });
  return true;
}

function handleResult(state: AgentState, r: AgentSyncResult, now: AgentClock, effects: AgentEffect[]): boolean {
  const request = state.in_flight!.request;
  if (r.kind === 'failed') {
    requestFailed(state, request, r, now, effects);
    return false;
  }

  const requested = state.requested_plan;
  if (r.kind === 'registered' && request.kind === 'register' && HEX_32.test(r.token) && requested && validDeadline(r.deadline) &&
    r.deadline.revision === 0 && r.deadline.grace_s === requested.grace_s &&
    r.deadline.conservative_at_server_ms - r.deadline.registered_at_server_ms === requested.eta_offset_s * 1_000) {
    state.token = r.token;
    state.trip = 'ARMED';
    applyDeadline(state, r.deadline);
    state.requested_plan = null;
    effects.push({ kind: 'outbox.ack', trip_id: r.trip_id, target: request });
  } else if (r.kind === 'pings_acked' && request.kind === 'pings' && acknowledgePings(state, request, r, effects)) {
    // The server snapshot carries the phase even when the batch is all duplicates.
  } else if (r.kind === 'status' && request.kind === 'status' && validDeadline(r.deadline)) {
    applyDeadline(state, r.deadline);
    state.status_required = false;
  } else if (r.kind === 'control_acked' && request.kind === 'control' &&
    (state.pending_control?.kind !== 'extend' || (r.deadline && state.last_acked_plan && validDeadline(r.deadline) &&
      r.deadline.revision === state.last_acked_plan.deadline.revision + 1 &&
      r.deadline.registered_at_server_ms === state.last_acked_plan.deadline.registered_at_server_ms))) {
    if (state.pending_control?.kind === 'extend' && r.deadline) applyDeadline(state, r.deadline);
    state.pending_control = null;
    effects.push({ kind: 'outbox.ack', trip_id: r.trip_id, target: request });
  } else {
    requestFailed(state, request, {
      kind: 'failed', request_id: r.request_id, trip_id: r.trip_id, code: 'invalid_server_ack', retryable: true,
    }, now, effects);
    return false;
  }

  if (r.snapshot) applySnapshot(state, r.snapshot, effects);
  if (state.trip === 'SAFE_CONFIRMED') state.next_ping_mono_ms = now.mono_ms + 60_000;
  if (state.abort_requested && state.token && !state.pending_control) {
    if (state.trip === 'ARMED' || state.trip === 'TRACKING') queueControl(state, { kind: 'cancel' }, effects);
    else if (!terminal(state)) {
      effects.push({
        kind: 'notify', id: `${r.trip_id}:abort_failed`, code: 'control_failed', detail: 'abort_after_deadline',
      });
      state.abort_requested = false;
    }
  }
  state.in_flight = null;
  state.failures = 0;
  state.retry_attempts = 0;
  state.retry_at_mono_ms = 0;
  state.sync_blocked = false;
  return true;
}

function work(state: AgentState, now: AgentClock, confirmedOnline: boolean, effects: AgentEffect[]): void {
  const plan = planNetworkSync(
    state.network, state.history, state.failures, state.distance_to_no_coverage_m, now.mono_ms, state.retry_attempts,
  );
  if (confirmedOnline && state.network?.transport !== 'none') plan.connectivity = 'ONLINE';
  state.sync_plan = plan;
  state.connectivity = plan.connectivity;
  const beforeLoss = plan.checkpoint_reasons.length > 0;
  if (!beforeLoss) state.checkpoint_queued = false;

  if (wantsPings(state)) {
    // A transition into degraded sampling may pull the next regular ping forward.
    state.next_ping_mono_ms = Math.min(state.next_ping_mono_ms, now.mono_ms + plan.ping_period_ms);
    const checkpoint = beforeLoss && !state.checkpoint_queued && plan.connectivity !== 'OFFLINE';
    if (checkpoint || now.mono_ms >= state.next_ping_mono_ms) {
      state.next_ping_mono_ms = now.mono_ms + plan.ping_period_ms;
      if (checkpoint) state.checkpoint_queued = true;
      const fix = state.last_fix?.mono_ms === state.queued_fix_mono_ms ? null : state.last_fix;
      if (fix) state.queued_fix_mono_ms = fix.mono_ms;
      effects.push({ kind: 'outbox.enqueue', item: {
        kind: checkpoint ? 'checkpoint' : 'ping', trip_id: state.trip_id!, seq: ++state.seq,
        t: fix?.t ?? now.wall_ms, fix, route_progress_m: state.route_progress_m,
        expected_offset_s: state.last_acked_plan!.expected_offset_s,
        check_in_offset_s: state.last_acked_plan!.eta_offset_s,
        battery_pct: state.battery_pct, obd: state.obd,
        checkpoint_reasons: checkpoint ? plan.checkpoint_reasons : [],
      } });
    }
  }

  if (state.trip_id === null) return;
  const request: AgentRequest | null = state.trip === 'REGISTRATION_PENDING' ? { kind: 'register' }
    : state.pending_control ? { kind: 'control', control_id: state.pending_control.id }
    : state.status_required || (state.trip === 'SAFE_CONFIRMED' && now.mono_ms >= state.next_ping_mono_ms) ? { kind: 'status' }
    : hasBacklog(state) ? { kind: 'pings', after_seq: state.acked_up_to, up_to_seq: state.seq, max_batch: PSP_MAX_BATCH_SIZE }
    : null;
  const canConnect = !state.sync_blocked && state.network?.transport !== 'none';
  if (request && canConnect && !state.in_flight && now.mono_ms >= state.retry_at_mono_ms) {
    const id = state.next_request_id++;
    state.in_flight = { id, request, expires_mono_ms: now.mono_ms + HTTP_TIMEOUT_MS };
    if (request.kind === 'register') state.registration_attempted = true;
    effects.push({ kind: 'http.send', request_id: id, trip_id: state.trip_id, token: state.token, request });
  }
  if (!terminal(state) || request) {
    let delay = plan.sample_period_ms;
    if (state.in_flight) delay = Math.min(delay, state.in_flight.expires_mono_ms - now.mono_ms);
    if (wantsPings(state)) delay = Math.min(delay, state.next_ping_mono_ms - now.mono_ms);
    if (request && canConnect && state.retry_at_mono_ms > now.mono_ms) {
      delay = Math.min(delay, state.retry_at_mono_ms - now.mono_ms);
    }
    effects.push({ kind: 'alarm.set', id: 'psp.tick', in_ms: Math.max(1, delay) });
  }
}

export const agentStep: AgentStep = (previous, input, now) => {
  if (input.kind === 'sync_result' && (input.r.trip_id !== previous.trip_id ||
    input.r.request_id !== previous.in_flight?.id)) return { state: previous, effects: [] };
  const state = { ...previous };
  const effects: AgentEffect[] = [];
  let confirmedOnline = false;
  // Restore may follow a device reboot with a reset monotonic clock.
  if (input.kind === 'restored') {
    state.in_flight = null;
    state.history = emptyNetworkHistory();
    state.network = null;
    state.last_fix = null;
    state.queued_fix_mono_ms = null;
    state.route_progress_m = null;
    state.distance_to_no_coverage_m = null;
    state.battery_pct = null;
    state.obd = null;
    const attempts = state.retry_attempts ?? state.failures;
    state.retry_at_mono_ms = now.mono_ms + (attempts ? retryDelayMs(state.trip_id ?? '', attempts) : 0);
    state.next_ping_mono_ms = now.mono_ms;
  } else if (input.kind === 'sync_result') {
    confirmedOnline = handleResult(state, input.r, now, effects);
  } else if (state.in_flight && now.mono_ms >= state.in_flight.expires_mono_ms) {
    const { request, id } = state.in_flight;
    requestFailed(state, request, {
      kind: 'failed', trip_id: state.trip_id!, request_id: id, code: 'timeout', retryable: true,
    }, now, effects);
  }
  switch (input.kind) {
    case 'user': handleUser(state, input.cmd, effects); break;
    case 'net':
      if (!state.network || input.s.t >= state.network.t || input.s.transport !== state.network.transport) {
        if (state.network && (state.network.rat !== input.s.rat || input.s.transport === 'none')) {
          state.history = emptyNetworkHistory();
        }
        if (state.network?.transport === 'none' && input.s.transport !== 'none' && state.failures > 0 &&
          (state.retry_attempts ?? state.failures) === state.failures) state.retry_at_mono_ms = now.mono_ms;
        state.network = normalizeNetworkSample(input.s);
        state.history = updateNetworkHistory(state.history, state.network, now.mono_ms);
      }
      break;
    case 'gnss': {
      const { fix } = input;
      if (state.trip_id && !terminal(state) && validLocationFix(fix) &&
        (!state.last_fix || fix.mono_ms > state.last_fix.mono_ms)) {
        state.last_fix = fix;
        const coverage = (state.last_acked_plan ?? state.requested_plan)?.coverage_route;
        const progress = input.route_progress_m ?? (coverage ? coverageRouteProgressM(fix, coverage, state.route_progress_m ?? 0) : null);
        state.route_progress_m = nonnegative(progress, 50_000_000);
        state.distance_to_no_coverage_m = input.distance_to_no_coverage_m !== undefined
          ? nonnegative(input.distance_to_no_coverage_m, 50_000_000)
          : coverage && state.route_progress_m !== null ? distanceToNoCoverageM(coverage, state.route_progress_m) : null;
      }
      break;
    }
    case 'obd': if (state.trip_id && !terminal(state)) state.obd = input.summary; break;
    case 'battery': if (state.trip_id && !terminal(state)) state.battery_pct = nonnegative(input.pct, 100); break;
  }
  work(state, now, confirmedOnline, effects);
  if (state.trip_id || previous.trip_id || effects.length) {
    effects.unshift({ kind: 'state.save', event: input.kind, at_wall_ms: now.wall_ms });
  }
  return { state, effects };
};

function nonnegative(value: number | null | undefined, max: number): number | null {
  return value != null && Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

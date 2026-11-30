import type { AgentDeadline, AgentEffect, AgentServerSnapshot, AgentState } from '@remiel/contracts/psp-agent';
import { PSP_MAX_GRACE_S, PSP_MIN_GRACE_S } from '@remiel/contracts/psp';

export function alertIsOpen(state: AgentState): boolean {
  return state.alert === 'RAISED' || state.alert === 'NOTIFIED' || state.alert === 'OPERATOR_ACK';
}

export function validDeadline(deadline: AgentDeadline): boolean {
  const checkInOffset = (deadline.conservative_at_server_ms - deadline.registered_at_server_ms) / 1_000;
  return Number.isSafeInteger(deadline.registered_at_server_ms) && deadline.registered_at_server_ms >= 0 &&
    Number.isSafeInteger(deadline.conservative_at_server_ms) &&
    Number.isSafeInteger(deadline.alert_at_server_ms) &&
    Number.isSafeInteger(deadline.revision) && deadline.revision >= 0 &&
    Number.isInteger(deadline.grace_s) &&
    Number.isSafeInteger(checkInOffset) && checkInOffset > 0 &&
    deadline.grace_s >= PSP_MIN_GRACE_S && deadline.grace_s <= PSP_MAX_GRACE_S &&
    deadline.alert_at_server_ms - deadline.conservative_at_server_ms === deadline.grace_s * 1_000;
}

export function applyDeadline(state: AgentState, deadline: AgentDeadline): void {
  const plan = state.last_acked_plan ?? state.requested_plan;
  if (!plan || !validDeadline(deadline)) return;
  const previous = state.last_acked_plan?.deadline;
  if (previous && (deadline.revision <= previous.revision ||
    deadline.registered_at_server_ms !== previous.registered_at_server_ms)) return;
  state.last_acked_plan = {
    ...plan,
    eta_offset_s: (deadline.conservative_at_server_ms - deadline.registered_at_server_ms) / 1_000,
    grace_s: deadline.grace_s,
    deadline,
  };
}

export function applySnapshot(state: AgentState, snapshot: AgentServerSnapshot, effects: AgentEffect[]): void {
  if (state.trip === 'CANCELLED' || state.trip === 'COMPLETED') return;
  if (state.trip === 'SAFE_CONFIRMED' && snapshot.trip !== 'COMPLETED') return;
  const sameAlert = !state.alert_id || snapshot.alert_id === state.alert_id;
  const closure = snapshot.closure;
  if (sameAlert && snapshot.alert_id && (snapshot.trip === 'SAFE_CONFIRMED' || snapshot.trip === 'COMPLETED') &&
    (closure?.kind === 'safe_confirm' || (closure?.kind === 'operator_close' && closure.reason.trim()))) {
    state.alert = closure.kind === 'safe_confirm' ? 'CLOSED_SAFE' : 'CLOSED_OPERATOR';
    state.alert_id = snapshot.alert_id ?? state.alert_id;
    state.trip = snapshot.trip;
    return;
  }
  if (snapshot.trip === 'ALERT_ACTIVE' || snapshot.trip === 'RECOVERY_PENDING') {
    if (!sameAlert) return;
    if (snapshot.trip === 'RECOVERY_PENDING' && state.trip !== 'RECOVERY_PENDING') {
      effects.push({
        kind: 'notify', id: `${state.trip_id}:${snapshot.alert_id ?? 'alert'}:recovery`, code: 'recovery_pending',
      });
    }
    state.trip = snapshot.trip;
    state.alert_id = snapshot.alert_id ?? state.alert_id;
    // Coarse trip status may omit the alert substate.
    if (snapshot.alert === 'OPERATOR_ACK' || (state.alert !== 'OPERATOR_ACK' && snapshot.alert === 'NOTIFIED')) {
      state.alert = snapshot.alert;
    } else if (state.alert === 'NONE') {
      state.alert = 'RAISED';
    }
    return;
  }
  if (alertIsOpen(state) || (snapshot.alert_id && state.trip !== 'SAFE_CONFIRMED')) return;
  if (snapshot.trip !== 'SAFE_CONFIRMED' && (snapshot.trip !== 'ARMED' || state.trip === 'ARMED')) {
    state.trip = snapshot.trip;
  }
}

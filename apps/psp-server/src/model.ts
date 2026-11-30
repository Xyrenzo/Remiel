import type {
  PspAlert, PspAlertState, PspConsent, PspDeadline, PspLastConfirmedFix, PspPlan,
  PspPredictedZone, PspTripState, PspTripStatus, PspTripView, PspZoneUnavailable,
} from '@remiel/contracts/psp';

export interface AlertRecord {
  alert_id: string;
  state: PspAlertState;
  kind: PspAlert['kind'];
  confirmed: boolean;
  late_evaluated: boolean;
  raised_at_ms: number;
  predicted_zone: PspPredictedZone | null;
  zone_unavailable: PspZoneUnavailable | null;
  closed_at_ms: number | null;
  operator_close_reason: string | null;
}

export interface Trip extends PspDeadline {
  trip_id: string;
  state: PspTripState;
  initial_check_in_at_ms: number;
  plan: PspPlan | null;
  contacts: string[];
  consent: PspConsent;
  acked_up_to: number;
  last_contact_at_ms: number | null;
  last_confirmed_fix: PspLastConfirmedFix | null;
  /** Smallest (server receipt - device clock) seen on accepted pings. Absent before the first ping. */
  clock_offset_ms?: number | null;
  alert: AlertRecord | null;
  reminder_at_ms: number | null;
  redact_at_ms: number | null;
  purge_at_ms: number | null;
}

export function statusOf(trip: Trip, now: number): PspTripStatus {
  return {
    trip_id: trip.trip_id,
    state: trip.state,
    server_now_ms: now,
    registered_at_ms: trip.registered_at_ms,
    check_in_at_ms: trip.check_in_at_ms,
    alert_at_ms: trip.alert_at_ms,
    grace_s: trip.grace_s,
    deadline_revision: trip.deadline_revision,
    alert_id: trip.alert?.alert_id ?? null,
    alert_state: trip.alert?.state ?? null,
    operator_close_reason: trip.alert?.operator_close_reason ?? null,
  };
}

export function viewOf(trip: Trip, now: number): PspTripView {
  return {
    ...statusOf(trip, now),
    last_confirmed_fix: trip.last_confirmed_fix,
    predicted_zone: trip.alert?.predicted_zone ?? null,
    zone_unavailable: trip.alert?.zone_unavailable ?? null,
  };
}

export function alertOf(trip: Trip): PspAlert | null {
  if (!trip.alert) return null;
  return {
    ...trip.alert,
    trip_id: trip.trip_id,
    trip_state: trip.state,
    last_contact_at_ms: trip.last_contact_at_ms,
    last_confirmed_fix: trip.last_confirmed_fix,
    plan: trip.plan,
  };
}

/** While an alert is open the zone is recomputed, because its upper bound grows with time. */
export const ZONE_REFRESH_MS = 5 * 60_000;

export function zoneRefreshAt(trip: Trip): number | null {
  const zone = trip.alert?.predicted_zone;
  return zone && trip.alert?.closed_at_ms === null ? zone.generated_at_ms + ZONE_REFRESH_MS : null;
}

export function nextActionAt(trip: Trip): number | null {
  const candidates = [trip.redact_at_ms, trip.purge_at_ms, trip.reminder_at_ms];
  if (trip.state === 'ARMED' || trip.state === 'TRACKING') candidates.push(trip.check_in_at_ms);
  if (trip.state === 'OVERDUE') candidates.push(trip.alert_at_ms);
  const refresh = zoneRefreshAt(trip);
  if (refresh !== null) candidates.push(refresh);
  const times = candidates.filter(time => time !== null);
  return times.length ? Math.min(...times) : null;
}

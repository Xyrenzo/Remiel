import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  PSP_MAX_EXTENSION_S, PSP_MAX_GRACE_S, PSP_MIN_GRACE_S, PSP_POLICY_FIELDS, PSP_POLICY_VERSION,
} from '@remiel/contracts/psp';
import type {
  PspCommand, PspCommandAck, PspDispatcherFeed, PspExtendRequest, PspNotificationKind, PspOperatorCloseRequest,
  PspPingBatchAck, PspPingBatchRequest, PspPolicy, PspRegisterAck, PspRegisterRequest, PspSafeRequest, PspTripStatus,
  PspTripView, PspZoneMap, PspPredictedZone, PspLastConfirmedFix, PspPlan,
} from '@remiel/contracts/psp';
import { ApiError } from './errors.ts';
import { alertOf, statusOf, viewOf, zoneRefreshAt } from './model.ts';
import type { Trip } from './model.ts';
import { Store } from './store.ts';
import { transition } from './transition.ts';
import type { TripEvent } from './transition.ts';
import type { Commands } from './validation.ts';
import { predictZone } from './zone.ts';
import type { Reachability } from './zone.ts';

const PIN_WINDOW_MS = 15 * 60_000;
const MAX_PIN_FAILURES = 5;
const RECOVERY_REMINDER_MS = 5 * 60_000;

export interface ServiceOptions {
  dbPath: string;
  secret: string;
  operatorToken: string;
  completedRetentionSeconds: number;
  alertRetentionSeconds: number;
  defaultGraceSeconds: number;
  now?: () => number;
  newAlertId?: () => string;
  /** With `map`, the dispatcher can also draw the zone (graph-reachability.ts). */
  reachable?: Reachability & {
    map?: (zone: PspPredictedZone | null, fix: PspLastConfirmedFix | null, plan: PspPlan | null) => PspZoneMap;
  };
}

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function sameHash(a: string, b: string): boolean {
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function hashPin(tripId: string, pin: string): string {
  return digest(`remiel-psp-pin-v1:${tripId}:${pin}`);
}

function openState(trip: Trip): boolean {
  return trip.state !== 'CANCELLED' && trip.state !== 'COMPLETED' && trip.state !== 'SAFE_CONFIRMED';
}

export class PspService {
  private readonly store: Store;
  private readonly now: () => number;
  private readonly newAlertId: () => string;
  private readonly operatorHash: string;
  private readonly options: ServiceOptions;

  constructor(options: ServiceOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.newAlertId = options.newAlertId ?? randomUUID;
    this.operatorHash = digest(options.operatorToken);
    this.store = new Store(options.dbPath, this.sign('database-key-v1', ''));
  }

  private sign(purpose: string, text: string): string {
    return createHmac('sha256', this.options.secret).update(purpose + '\0' + text).digest('hex');
  }

  policy(): PspPolicy {
    return {
      policy_version: PSP_POLICY_VERSION, simulator_only: true, fields: PSP_POLICY_FIELDS,
      completed_retention_s: this.options.completedRetentionSeconds, alert_retention_s: this.options.alertRetentionSeconds,
      default_grace_s: this.options.defaultGraceSeconds, min_grace_s: PSP_MIN_GRACE_S, max_grace_s: PSP_MAX_GRACE_S,
    };
  }

  register(input: PspRegisterRequest): { ack: PspRegisterAck; replay: boolean } {
    return this.store.transaction(() => {
      const now = this.now();
      const fingerprint = this.sign('registration-body-v1', JSON.stringify(input));
      // Reproduce an ACK lost in transit without persisting the bearer or registration nonce.
      const token = this.sign('trip-token-v1', input.trip_id + ':' + input.registration_nonce);
      const existing = this.store.get(input.trip_id);
      if (existing) {
        if (!sameHash(existing.credentials.registration_fingerprint, fingerprint)) {
          throw new ApiError(409, 'idempotency_conflict', 'This trip_id is already registered with a different request');
        }
        const ack = JSON.parse(existing.registrationAck) as Omit<PspRegisterAck, 'token'>;
        return { ack: { ...ack, token }, replay: true };
      }
      const { consent } = input;
      const policy = this.policy();
      if (consent.completed_retention_s !== policy.completed_retention_s || consent.alert_retention_s !== policy.alert_retention_s) {
        throw new ApiError(409, 'consent_policy_changed', 'Refresh /policy and ask for consent again');
      }
      if (input.eta_offset_s <= 0) throw new ApiError(409, 'deadline_in_past', 'Check-in must be in the future');
      const grace = input.grace_s ?? policy.default_grace_s;
      const checkIn = now + input.eta_offset_s * 1000;
      const trip: Trip = {
        trip_id: input.trip_id, state: 'ARMED', plan: input.plan, contacts: input.contacts, consent,
        registered_at_ms: now, check_in_at_ms: checkIn, initial_check_in_at_ms: checkIn,
        alert_at_ms: checkIn + grace * 1000, grace_s: grace, deadline_revision: 0,
        acked_up_to: 0, last_contact_at_ms: null, last_confirmed_fix: null, alert: null,
        reminder_at_ms: null, redact_at_ms: null, purge_at_ms: null,
      };
      const ack = { ...statusOf(trip, now), ack: 'registered' } as const;
      this.store.create(trip, {
        registration_fingerprint: fingerprint, token_hash: digest(token),
        pin_verifier: this.sign('pin-verifier-v1', input.pin_hash),
      }, JSON.stringify(ack));
      this.store.append(trip.trip_id, 'registered', now, {
        payload: { plan: input.plan, contacts: input.contacts, consent, deadline: ack },
      });
      return { ack: { ...ack, token }, replay: false };
    });
  }

  status(tripId: string, token: string): PspTripView {
    return this.withTrip(tripId, token, false, (trip, now) => viewOf(trip, now));
  }

  pings(input: PspPingBatchRequest, token: string): PspPingBatchAck {
    return this.withTrip(input.trip_id, token, false, (trip, now) => {
      const results: PspPingBatchAck['results'] = [];
      let accepted = false;
      let newFix = false;
      let fillsGap = false;
      for (const ping of input.pings) {
        const inserted = this.store.append(trip.trip_id, 'ping_received', now, {
          seq: ping.seq, payload: trip.plan ? ping : undefined,
        });
        results.push({ seq: ping.seq, status: inserted ? 'accepted' : 'duplicate' });
        if (!inserted) continue;
        accepted = true;
        if (openState(trip) && trip.plan) {
          trip.clock_offset_ms = Math.min(trip.clock_offset_ms ?? Infinity, now - ping.device_time_ms);
        }
        fillsGap ||= ping.seq === trip.acked_up_to + 1;
        if (openState(trip) && trip.plan && ping.fix && ping.seq > (trip.last_confirmed_fix?.seq ?? 0)) {
          trip.last_confirmed_fix = {
            ...ping.fix, source: 'device_gps', status: 'observed', seq: ping.seq,
            device_time_ms: ping.device_time_ms, received_at_ms: now,
          };
          newFix = true;
        }
      }
      if (accepted) {
        if (fillsGap) trip.acked_up_to = this.store.contiguousSequence(trip.trip_id, trip.acked_up_to);
        if (openState(trip) && trip.plan) trip.last_contact_at_ms = now;
        if (newFix && trip.alert) this.refreshZone(trip, now);
        this.recordTransition(trip, 'ping', now);
        this.store.save(trip);
      }
      return { ...statusOf(trip, now), ack: 'pings', acked_up_to: trip.acked_up_to, results };
    });
  }

  command<K extends PspCommand>(tripId: string, token: string, kind: K, input: Commands[K]): PspCommandAck {
    const operator = kind === 'operator_ack' || kind === 'operator_close';
    return this.withTrip(tripId, token, operator, (trip, now, pinVerifier) => {
      const fingerprint = this.sign('command-body-v1', JSON.stringify({ kind, input }));
      const previous = this.store.commandAck(tripId, input.request_id);
      if (previous) {
        if (!sameHash(previous.fingerprint, fingerprint)) {
          throw new ApiError(409, 'idempotency_conflict', 'This request_id is already used for a different command');
        }
        return previous.ack;
      }
      const applied = transition(this.machine(trip), kind);
      if (!applied) throw new ApiError(409, 'invalid_state', 'This command is unavailable in the current trip state', { trip: statusOf(trip, now) });

      let payload: unknown;
      if (kind === 'extend') {
        const change = input as PspExtendRequest;
        this.extend(trip, change, now);
        payload = { check_in_at_ms: trip.check_in_at_ms, alert_at_ms: trip.alert_at_ms, revision: trip.deadline_revision };
      }
      if (kind === 'safe') this.verifyPin(trip, (input as PspSafeRequest).pin, pinVerifier, now);
      if (kind === 'operator_close' && trip.alert) {
        trip.alert.operator_close_reason = (input as PspOperatorCloseRequest).reason;
        payload = { reason: trip.alert.operator_close_reason };
      }
      if (kind === 'manual_sos') this.raise(trip, now, 'manual', false);
      if (kind === 'need_help' && trip.alert) trip.alert.confirmed = true;
      this.apply(trip, applied, now);
      const ack: PspCommandAck = { ...statusOf(trip, now), ack: kind, request_id: input.request_id };
      this.store.append(tripId, kind, now, { requestId: input.request_id, fingerprint, ack, payload });
      this.enqueue(trip, applied.notify);
      this.store.save(trip);
      return ack;
    });
  }

  private withTrip<T>(tripId: string, token: string, operator: boolean,
    action: (trip: Trip, now: number, pinVerifier: string) => T): T {
    if (operator) this.requireOperator(token);
    const result = this.store.transaction(() => {
      const stored = this.store.get(tripId);
      if (!stored) throw new ApiError(404, 'not_found', 'Trip not found');
      const { trip, credentials } = stored;
      if (!operator && !sameHash(credentials.token_hash, digest(token))) throw new ApiError(401, 'unauthorized', 'Invalid trip token');
      const now = this.now();
      this.evaluateDeadline(trip, now, false);
      try {
        return action(trip, now, credentials.pin_verifier);
      } catch (error) {
        // Expected command failures leave deadline decisions and PIN-attempt limits committed.
        if (error instanceof ApiError) return error;
        throw error;
      }
    });
    if (result instanceof ApiError) throw result;
    return result;
  }

  private extend(trip: Trip, input: PspExtendRequest, now: number): void {
    const extra = { trip: statusOf(trip, now) };
    if (trip.deadline_revision !== input.expected_revision) {
      throw new ApiError(409, 'deadline_revision_conflict', 'Use the latest acknowledged deadline revision', extra);
    }
    const maximum = (trip.initial_check_in_at_ms - trip.registered_at_ms) / 1000 + PSP_MAX_EXTENSION_S;
    if (input.eta_offset_s > maximum) throw new ApiError(409, 'extension_limit', 'Check-in exceeds the trip extension limit', extra);
    const checkIn = trip.registered_at_ms + input.eta_offset_s * 1000;
    if (checkIn <= now) throw new ApiError(409, 'deadline_in_past', 'Check-in must be in the future', extra);
    trip.check_in_at_ms = checkIn;
    trip.alert_at_ms = checkIn + trip.grace_s * 1000;
    trip.deadline_revision++;
  }

  private verifyPin(trip: Trip, pin: string, verifier: string, now: number): void {
    const previous = this.store.pinAttempts(trip.trip_id);
    const current = previous && previous.expires_at_ms > now ? previous : { attempts: 0, expires_at_ms: now + PIN_WINDOW_MS };
    if (current.attempts >= MAX_PIN_FAILURES) {
      throw new ApiError(429, 'pin_rate_limited', 'Too many PIN attempts', { retry_after_s: Math.ceil((current.expires_at_ms - now) / 1000) });
    }
    if (!sameHash(verifier, this.sign('pin-verifier-v1', hashPin(trip.trip_id, pin)))) {
      this.store.savePinAttempts(trip.trip_id, current.attempts + 1, current.expires_at_ms);
      throw new ApiError(403, 'invalid_pin', 'Incorrect PIN');
    }
    this.store.clearPinAttempts(trip.trip_id);
  }

  private requireOperator(token: string): void {
    if (!sameHash(this.operatorHash, digest(token))) throw new ApiError(401, 'unauthorized', 'Invalid operator token');
  }

  private machine(trip: Trip): Parameters<typeof transition>[0] {
    return { trip: trip.state, alert: trip.alert?.state ?? null };
  }

  private apply(trip: Trip, next: NonNullable<ReturnType<typeof transition>>, now: number): void {
    if (next.trip !== trip.state) {
      trip.reminder_at_ms = next.trip === 'RECOVERY_PENDING' ? now + RECOVERY_REMINDER_MS : null;
    }
    trip.state = next.trip;
    if (trip.alert && next.alert) {
      trip.alert.state = next.alert;
      if (next.trip === 'SAFE_CONFIRMED' && trip.alert.closed_at_ms === null) trip.alert.closed_at_ms = now;
    }
    if ((next.trip === 'COMPLETED' || next.trip === 'CANCELLED') && trip.purge_at_ms === null) {
      trip.purge_at_ms = Math.max(trip.redact_at_ms ?? now, now + trip.consent.completed_retention_s * 1000);
    }
  }

  private enqueue(trip: Trip, notification: PspNotificationKind | undefined): void {
    if (!notification) return;
    const alert = alertOf(trip);
    if (alert) this.store.enqueue(trip, notification, alert);
  }

  private recordTransition(trip: Trip, event: TripEvent, now: number, payload?: unknown): boolean {
    const next = transition(this.machine(trip), event);
    if (!next || (next.trip === trip.state && next.alert === (trip.alert?.state ?? null))) return false;
    this.store.append(trip.trip_id, event, now, { payload });
    this.apply(trip, next, now);
    this.enqueue(trip, next.notify);
    return true;
  }

  private refreshZone(trip: Trip, now: number): void {
    if (trip.alert) Object.assign(trip.alert, this.zone(trip, now));
  }

  private zone(trip: Trip, now: number): ReturnType<typeof predictZone> {
    return predictZone(trip.last_confirmed_fix, trip.plan, now, this.options.reachable,
      { offset_ms: trip.clock_offset_ms ?? null, not_before_ms: trip.registered_at_ms });
  }

  private raise(trip: Trip, now: number, kind: 'deadline' | 'manual', late: boolean): void {
    trip.alert = {
      alert_id: this.newAlertId(), state: 'RAISED', kind, confirmed: kind === 'manual',
      late_evaluated: late, raised_at_ms: now, closed_at_ms: null, operator_close_reason: null,
      ...this.zone(trip, now),
    };
    trip.redact_at_ms = now + trip.consent.alert_retention_s * 1000;
  }

  private evaluateDeadline(trip: Trip, now: number, startup: boolean): void {
    let changed = false;
    if ((trip.state === 'ARMED' || trip.state === 'TRACKING') && now >= trip.check_in_at_ms) {
      changed = this.recordTransition(trip, 'check_in_due', now, { user_notice: 'available_in_trip_status' });
    }
    if (trip.state === 'OVERDUE' && now >= trip.alert_at_ms) {
      // Resolve the transition before installing the alert record, then journal before queuing delivery.
      const next = transition(this.machine(trip), 'alert_due');
      if (!next) throw new Error('OVERDUE trip cannot raise its deadline alert');
      this.raise(trip, now, 'deadline', startup && now > trip.alert_at_ms);
      this.store.append(trip.trip_id, 'alert_due', now, { payload: { late_evaluated: trip.alert?.late_evaluated } });
      this.apply(trip, next, now);
      this.enqueue(trip, next.notify);
      changed = true;
    }
    if (trip.state === 'RECOVERY_PENDING' && trip.reminder_at_ms !== null && now >= trip.reminder_at_ms) {
      this.store.append(trip.trip_id, 'safety_confirmation_due', now, { payload: { user_notice: 'available_in_trip_status' } });
      trip.reminder_at_ms = null;
      changed = true;
    }
    const refreshAt = zoneRefreshAt(trip);
    if (refreshAt !== null && now >= refreshAt) {
      this.refreshZone(trip, now);
      changed = true;
    }
    if (changed) this.store.save(trip);
  }

  watchdog(startup = false): void {
    const now = this.now();
    let removed = false;
    for (const tripId of this.store.dueTrips(now)) {
      removed = this.store.transaction(() => {
        const stored = this.store.get(tripId);
        if (!stored) return false;
        const { trip } = stored;
        if (trip.purge_at_ms !== null && now >= trip.purge_at_ms) {
          this.store.purge(tripId);
          return true;
        }
        this.evaluateDeadline(trip, now, startup);
        if (trip.redact_at_ms === null || now < trip.redact_at_ms) return false;
        trip.plan = null;
        trip.last_contact_at_ms = null;
        trip.last_confirmed_fix = null;
        trip.clock_offset_ms = null;
        trip.redact_at_ms = null;
        if (trip.alert) {
          trip.alert.predicted_zone = null;
          trip.alert.zone_unavailable = 'retention_expired';
          trip.alert.operator_close_reason = null;
        }
        this.store.redact(tripId);
        this.store.append(tripId, 'retention_redacted', now);
        this.store.save(trip);
        return true;
      }) || removed;
    }
    this.dispatch();
    if (removed) this.store.checkpoint();
  }

  private dispatch(): void {
    this.store.transaction(() => {
      const now = this.now();
      for (const tripId of this.store.deliver(now)) {
        const stored = this.store.get(tripId);
        if (!stored) continue;
        const { trip } = stored;
        const notified = this.recordTransition(trip, 'delivered', now);
        const completed = this.recordTransition(trip, 'completed', now);
        if (notified || completed) this.store.save(trip);
      }
    });
  }

  /**
   * The open or closed alert of a trip as map features for the dispatcher: the last confirmed fix, the planned
   * route and the ranked zone, each with its own role. Empty when no graph that can draw is configured.
   */
  zoneMap(tripId: string, token: string): PspZoneMap {
    this.requireOperator(token);
    const trip = this.store.get(tripId)?.trip;
    if (!trip?.alert) throw new ApiError(404, 'not_found', 'No alert for this trip');
    const draw = this.options.reachable?.map;
    if (!draw) return { type: 'FeatureCollection', bbox: null, generated_at_ms: null, elapsed_s: null, synthetic: false, features: [] };
    return draw(trip.alert.predicted_zone, trip.last_confirmed_fix, trip.plan);
  }

  feed(token: string): PspDispatcherFeed {
    this.requireOperator(token);
    this.dispatch();
    const alerts = this.store.alertTrips().map(alertOf).filter(alert => alert !== null);
    return { server_now_ms: this.now(), simulator_only: true, alerts, deliveries: this.store.deliveries() };
  }

  close(): void {
    this.store.close();
  }
}

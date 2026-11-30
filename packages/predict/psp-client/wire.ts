import type {
  AgentDeadline, AgentEffect, AgentOutboxItem, AgentServerSnapshot, AgentSyncResult,
} from '@remiel/contracts/psp-agent';
import { validDeadline } from '../psp-agent/server-state.ts';

export type AgentHttpEffect = Extract<AgentEffect, { kind: 'http.send' }>;

export interface PspHttpRequest {
  method: 'GET' | 'POST';
  path: string;
  headers: Record<string, string>;
  body?: object;
}

export interface PreparedPspRequest {
  http: PspHttpRequest;
  sent_seqs: readonly number[];
  command?: { kind: string; uuid: string; extension?: { offset_s: number; previous_revision: number } };
}

export interface PspHttpResponse {
  status: number;
  body: unknown;
}

type Ping = Extract<AgentOutboxItem, { kind: 'ping' | 'checkpoint' }>;

function bounded(value: number | null | undefined, min: number, max: number): number | undefined {
  return value != null && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
}

function ping(item: Ping) {
  const fix = item.fix;
  const speed = bounded(fix?.speed_mps, 0, 1_000 / 3.6);
  return {
    seq: item.seq, device_time_ms: item.t,
    fix: fix?.kind === 'observed' ? {
      lat: fix.lat, lon: fix.lon, accuracy_m: fix.acc_m, speed_kmh: speed === undefined ? undefined : 3.6 * speed,
      heading_deg: bounded(fix.bearing, 0, 360),
    } : undefined,
    battery_pct: item.battery_pct ?? undefined,
    route_progress_m: item.route_progress_m ?? undefined,
    expected_offset_s: item.expected_offset_s,
    check_in_offset_s: item.check_in_offset_s,
    telemetry_summary: item.obd ? {
      fuel_pct: bounded(item.obd.fuel_pct, 0, 100),
      coolant_c: bounded(item.obd.coolant_c, -100, 250),
    } : undefined,
    checkpoint: item.kind === 'checkpoint' ? true : undefined,
  };
}

/** Shared wire encoder for Node and the Android effect interpreter. */
export function preparePspRequest(effect: AgentHttpEffect, stored: readonly AgentOutboxItem[]): PreparedPspRequest {
  const { request, trip_id, token } = effect;
  const headers: Record<string, string> = { accept: 'application/json' };
  const path = '/trips/' + encodeURIComponent(trip_id);
  const items = stored.filter(item => item.trip_id === trip_id);
  if (request.kind === 'register') {
    const item = items.find(record => record.kind === 'register');
    if (!item) throw new Error('Registration record missing');
    const plan = item.plan;
    return {
      http: { method: 'POST', path: '/trips', headers: { ...headers, 'content-type': 'application/json' }, body: {
        trip_id, registration_nonce: plan.registration_nonce,
        plan: { synthetic: plan.synthetic, edge_ids: plan.route_edge_ids, path: plan.path },
        eta_offset_s: plan.eta.conservative_s, grace_s: item.grace_s,
        pin_hash: plan.pin_hash, contacts: plan.contacts, consent: plan.consent,
      } },
      sent_seqs: [],
    };
  }
  if (!token) throw new Error('Trip token missing');
  headers.authorization = 'Bearer ' + token;
  if (request.kind === 'status') return { http: { method: 'GET', path, headers }, sent_seqs: [] };
  headers['content-type'] = 'application/json';
  if (request.kind === 'control') {
    const item = items.find(record => record.kind === 'control' && record.control_id === request.control_id);
    if (!item || item.kind !== 'control') throw new Error('Control record missing');
    const { command, request_uuid } = item;
    const kind = command.kind === 'safe_confirm' ? 'safe' : command.kind;
    const body = {
      request_id: request_uuid,
      ...(command.kind === 'extend'
        ? { eta_offset_s: command.eta_offset_s, expected_revision: command.expected_revision }
        : command.kind === 'safe_confirm' ? { pin: command.pin } : {}),
    };
    return {
      // The server routes are hyphenated (/manual-sos, /need-help); `ack` keeps the command kind.
      http: { method: 'POST', path: path + '/' + kind.replace('_', '-'), headers, body },
      sent_seqs: [], command: {
        kind, uuid: request_uuid,
        ...(command.kind === 'extend' ? {
          extension: { offset_s: command.eta_offset_s, previous_revision: command.expected_revision },
        } : {}),
      },
    };
  }
  const pings = items.filter((item): item is Ping => (item.kind === 'ping' || item.kind === 'checkpoint') &&
    item.seq > request.after_seq && item.seq <= request.up_to_seq)
    .sort((a, b) => a.seq - b.seq)
    .slice(0, request.max_batch)
    .map(ping);
  if (!pings.length) throw new Error('Pending ping records missing');
  return {
    http: { method: 'POST', path: path + '/pings', headers, body: { trip_id, pings } },
    sent_seqs: pings.map(item => item.seq),
  };
}

const TRIP_STATES = [
  'ARMED', 'TRACKING', 'OVERDUE', 'ALERT_ACTIVE', 'RECOVERY_PENDING', 'SAFE_CONFIRMED', 'COMPLETED', 'CANCELLED',
] as const;

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function statusOf(value: unknown, tripId: string): { snapshot: AgentServerSnapshot; deadline: AgentDeadline } | null {
  const body = object(value);
  const trip = TRIP_STATES.find(phase => phase === body.state);
  if (!trip || body.trip_id !== tripId || !Number.isSafeInteger(body.server_now_ms)) return null;
  const deadline = {
    registered_at_server_ms: body.registered_at_ms, conservative_at_server_ms: body.check_in_at_ms,
    alert_at_server_ms: body.alert_at_ms, grace_s: body.grace_s, revision: body.deadline_revision,
  } as AgentDeadline;
  if (!validDeadline(deadline)) return null;
  const snapshot: AgentServerSnapshot = { trip };
  if (typeof body.alert_id === 'string') snapshot.alert_id = body.alert_id;
  if (snapshot.alert_id) {
    const alert = body.alert_state;
    if (alert === 'RAISED' || alert === 'NOTIFIED' || alert === 'OPERATOR_ACK') snapshot.alert = alert;
    if (alert === 'CLOSED_SAFE') snapshot.closure = { kind: 'safe_confirm' };
    if (alert === 'CLOSED_OPERATOR' && typeof body.operator_close_reason === 'string' && body.operator_close_reason.trim()) {
      snapshot.closure = { kind: 'operator_close', reason: body.operator_close_reason };
    }
  }
  return { snapshot, deadline };
}

/** Validate a response against the trip, pending command UUID and actual records sent. */
export function decodePspResponse(
  effect: AgentHttpEffect, prepared: PreparedPspRequest, response: PspHttpResponse,
): AgentSyncResult {
  const { request_id, trip_id, request } = effect;
  const ids = { request_id, trip_id };
  const body = object(response.body);
  if (response.status < 200 || response.status >= 300) {
    const error = object(body.error);
    const code = typeof error.code === 'string' && /^[a-z_]{1,60}$/.test(error.code) ? error.code : 'http_error';
    const snapshot = statusOf(error.trip, trip_id)?.snapshot;
    const retryAfter = bounded(error.retry_after_s as number | undefined, 1, 86_400);
    return {
      ...ids, kind: 'failed', code, server_reached: true,
      retryable: response.status >= 500 || response.status === 408 || response.status === 429,
      ...(retryAfter === undefined ? {} : { retry_after_ms: 1_000 * retryAfter }),
      ...(snapshot ? { snapshot } : {}),
      registration_rejected: request.kind === 'register' &&
        (code === 'deadline_in_past' || code === 'consent_policy_changed' || code === 'invalid_request' || code === 'payload_too_large'),
    };
  }
  const parsed = statusOf(body, trip_id);
  const bad: AgentSyncResult = { ...ids, kind: 'failed', code: 'invalid_server_ack', retryable: true, server_reached: true };
  if (!parsed) return bad;
  const { snapshot, deadline } = parsed;
  if (request.kind === 'register' && body.ack === 'registered' &&
    typeof body.token === 'string' && /^[a-f0-9]{64}$/.test(body.token)) {
    return { ...ids, kind: 'registered', token: body.token, snapshot, deadline };
  }
  if (request.kind === 'status') return { ...ids, kind: 'status', snapshot, deadline };
  if (request.kind === 'control' && prepared.command &&
    body.ack === prepared.command.kind && body.request_id === prepared.command.uuid) {
    const extension = prepared.command.extension;
    if (extension && (deadline.revision !== extension.previous_revision + 1 ||
      deadline.conservative_at_server_ms - deadline.registered_at_server_ms !== extension.offset_s * 1_000)) return bad;
    if (prepared.command.kind === 'safe' && (snapshot.trip === 'SAFE_CONFIRMED' || snapshot.trip === 'COMPLETED')) {
      snapshot.closure = { kind: 'safe_confirm' };
    }
    return { ...ids, kind: 'control_acked', snapshot, deadline };
  }
  if (request.kind === 'pings' && body.ack === 'pings' && Array.isArray(body.results) &&
    Number.isSafeInteger(body.acked_up_to) && body.results.length === prepared.sent_seqs.length) {
    const confirmed = new Set<number>();
    for (const result of body.results) {
      const { seq, status } = object(result);
      if (typeof seq !== 'number' || (status !== 'accepted' && status !== 'duplicate')) return bad;
      confirmed.add(seq);
    }
    if (prepared.sent_seqs.every(seq => confirmed.has(seq))) {
      return { ...ids, kind: 'pings_acked', acked_up_to: body.acked_up_to as number, acked_seqs: prepared.sent_seqs, snapshot };
    }
  }
  return bad;
}

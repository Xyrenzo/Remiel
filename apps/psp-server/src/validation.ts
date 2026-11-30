import {
  PSP_MAX_BATCH_SIZE, PSP_MAX_GRACE_S, PSP_MAX_INITIAL_ETA_S, PSP_MIN_GRACE_S, PSP_POLICY_VERSION,
} from '@remiel/contracts/psp';
import type {
  PspCommand, PspCommandRequest, PspCoordinates, PspExtendRequest, PspFix,
  PspOperatorCloseRequest, PspPing, PspPingBatchRequest, PspPlan, PspRegisterRequest,
  PspSafeRequest, PspTelemetrySummary,
} from '@remiel/contracts/psp';
import { ApiError } from './errors.ts';

type Input = Record<string, unknown>;

export type Commands = {
  [K in PspCommand]: K extends 'extend' ? PspExtendRequest
    : K extends 'safe' ? PspSafeRequest
    : K extends 'operator_close' ? PspOperatorCloseRequest : PspCommandRequest;
};

function invalid(field: string): never {
  throw new ApiError(400, 'invalid_request', `Invalid ${field}`);
}

function object(value: unknown, field: string, allowed: readonly string[]): Input {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid(field);
  const input = value as Input;
  if (Object.keys(input).some(key => !allowed.includes(key))) invalid(field);
  return input;
}

function string(value: unknown, field: string, pattern: RegExp): string {
  if (typeof value !== 'string' || !pattern.test(value)) invalid(field);
  return value;
}

export function uuid(value: unknown, field: string): string {
  return string(value, field, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
}

function number(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) invalid(field);
  return value;
}

function integer(value: unknown, field: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const result = number(value, field, min, max);
  if (!Number.isSafeInteger(result)) invalid(field);
  return result;
}

function array(value: unknown, field: string, min: number, max: number): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid(field);
  return value;
}

function boolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') invalid(field);
  return value;
}

function coordinates(value: Input): PspCoordinates {
  return { lat: number(value.lat, 'lat', -90, 90), lon: number(value.lon, 'lon', -180, 180) };
}

function plan(value: unknown): PspPlan {
  const input = object(value, 'plan', ['synthetic', 'edge_ids', 'path']);
  const edge_ids = array(input.edge_ids, 'edge_ids', 0, 4_000)
    .map(id => string(id, 'edge_id', /^[\p{L}\p{N}_.:/-]{1,128}$/u));
  const result: PspPlan = { synthetic: boolean(input.synthetic, 'synthetic'), edge_ids };
  if (input.path !== undefined) {
    result.path = array(input.path, 'path', 2, 4_000).map(point => coordinates(object(point, 'point', ['lat', 'lon'])));
  }
  if (edge_ids.length === 0 && !result.path) invalid('plan route');
  return result;
}

export function registration(value: unknown): PspRegisterRequest {
  const input = object(value, 'registration', ['trip_id', 'registration_nonce', 'plan', 'eta_offset_s', 'grace_s', 'pin_hash', 'contacts', 'consent']);
  const consent = object(input.consent, 'consent', ['accepted', 'policy_version', 'completed_retention_s', 'alert_retention_s']);
  if (consent.accepted !== true) invalid('consent.accepted');
  if (consent.policy_version !== PSP_POLICY_VERSION) {
    throw new ApiError(409, 'consent_policy_changed', 'Refresh /policy and ask for consent again');
  }
  const contacts = array(input.contacts, 'contacts', 1, 5)
    .map(alias => string(alias, 'contact alias', /^test:[a-z][a-z0-9_-]{0,31}$/));
  if (new Set(contacts).size !== contacts.length) invalid('duplicate contacts');
  const result: PspRegisterRequest = {
    trip_id: uuid(input.trip_id, 'trip_id'),
    registration_nonce: string(input.registration_nonce, 'registration_nonce', /^[a-f0-9]{64}$/),
    plan: plan(input.plan),
    eta_offset_s: integer(input.eta_offset_s, 'eta_offset_s', Number.MIN_SAFE_INTEGER, PSP_MAX_INITIAL_ETA_S),
    pin_hash: string(input.pin_hash, 'pin_hash', /^[a-f0-9]{64}$/),
    contacts,
    consent: {
      accepted: true, policy_version: PSP_POLICY_VERSION,
      completed_retention_s: integer(consent.completed_retention_s, 'consent.completed_retention_s', 1),
      alert_retention_s: integer(consent.alert_retention_s, 'consent.alert_retention_s', 1),
    },
  };
  if (input.grace_s !== undefined) result.grace_s = integer(input.grace_s, 'grace_s', PSP_MIN_GRACE_S, PSP_MAX_GRACE_S);
  return result;
}

function fix(value: unknown): PspFix {
  const input = object(value, 'fix', ['lat', 'lon', 'accuracy_m', 'speed_kmh', 'heading_deg']);
  const result: PspFix = { ...coordinates(input), accuracy_m: number(input.accuracy_m, 'accuracy_m', 0, 100_000) };
  if (input.speed_kmh !== undefined) result.speed_kmh = number(input.speed_kmh, 'speed_kmh', 0, 1_000);
  if (input.heading_deg !== undefined) result.heading_deg = number(input.heading_deg, 'heading_deg', 0, 360);
  return result;
}

function telemetry(value: unknown): PspTelemetrySummary {
  const input = object(value, 'telemetry_summary', ['fuel_pct', 'range_km', 'coolant_c']);
  const result: PspTelemetrySummary = {};
  if (input.fuel_pct !== undefined) result.fuel_pct = number(input.fuel_pct, 'fuel_pct', 0, 100);
  if (input.range_km !== undefined) result.range_km = number(input.range_km, 'range_km', 0, 10_000);
  if (input.coolant_c !== undefined) result.coolant_c = number(input.coolant_c, 'coolant_c', -100, 250);
  return result;
}

function ping(value: unknown): PspPing {
  const input = object(value, 'ping', [
    'seq', 'device_time_ms', 'fix', 'battery_pct', 'route_progress_m', 'expected_offset_s',
    'check_in_offset_s', 'telemetry_summary', 'checkpoint',
  ]);
  const result: PspPing = {
    seq: integer(input.seq, 'seq', 1, Number.MAX_SAFE_INTEGER - 1),
    device_time_ms: integer(input.device_time_ms, 'device_time_ms', 0, 8_640_000_000_000_000),
  };
  if (input.fix !== undefined) result.fix = fix(input.fix);
  if (input.battery_pct !== undefined) result.battery_pct = number(input.battery_pct, 'battery_pct', 0, 100);
  if (input.route_progress_m !== undefined) result.route_progress_m = number(input.route_progress_m, 'route_progress_m', 0, 50_000_000);
  if (input.expected_offset_s !== undefined) result.expected_offset_s = integer(input.expected_offset_s, 'expected_offset_s', 0);
  if (input.check_in_offset_s !== undefined) result.check_in_offset_s = integer(input.check_in_offset_s, 'check_in_offset_s', 0);
  if (input.telemetry_summary !== undefined) result.telemetry_summary = telemetry(input.telemetry_summary);
  if (input.checkpoint !== undefined) result.checkpoint = boolean(input.checkpoint, 'checkpoint');
  return result;
}

export function pingBatch(value: unknown, tripId: string): PspPingBatchRequest {
  const input = object(value, 'batch', ['trip_id', 'pings']);
  const trip_id = uuid(input.trip_id, 'trip_id');
  if (trip_id !== tripId) invalid('trip_id does not match URL');
  return { trip_id, pings: array(input.pings, 'pings', 1, PSP_MAX_BATCH_SIZE).map(ping) };
}

export function command<K extends PspCommand>(kind: K, value: unknown): Commands[K] {
  const fields = ['request_id'];
  if (kind === 'extend') fields.push('eta_offset_s', 'expected_revision');
  if (kind === 'safe') fields.push('pin');
  if (kind === 'operator_close') fields.push('reason');
  const input = object(value, 'command', fields);
  const result: Commands[PspCommand] = { request_id: uuid(input.request_id, 'request_id') };
  if (kind === 'extend') {
    Object.assign(result, {
      eta_offset_s: integer(input.eta_offset_s, 'eta_offset_s', Number.MIN_SAFE_INTEGER),
      expected_revision: integer(input.expected_revision, 'expected_revision', 0),
    });
  }
  if (kind === 'safe') Object.assign(result, { pin: string(input.pin, 'pin', /^\d{4,8}$/) });
  if (kind === 'operator_close') {
    if (typeof input.reason !== 'string') invalid('reason');
    Object.assign(result, { reason: string(input.reason.trim(), 'reason', /^[^\p{C}]{1,500}$/u) });
  }
  return result as Commands[K];
}

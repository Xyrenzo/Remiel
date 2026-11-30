// @remiel/core/num — owner: CORE (S1). Fixed-point arithmetic (ADR-004, DEF-01).
//
// Units (all exact integers held in `number`, safe below 2^53):
//   Nkm  — nano-kilometres: len_km × 1e9.
//   Ns   — nanoseconds. Drive time of an edge = nkm × (3600 / speed) with 3600/speed ∈ {60, 90, 120, 240}
//          for 60/40/30/15 km/h (ТЗ §4.1–4.2), so drive times are exact. (ADR-004 "half-minutes" t2 = Ns / 30.)
//          Nanoseconds also represent ISO times with second/millisecond precision exactly.
//   Nano — any other decimal input (°C, m/s, mm, m, litres, fractions) × 1e9.
//   Ratio — exact rational (bigint) for derived quantities (range × fraction, water per person per day).
// Comparisons with thresholds happen on these exact values before rounding (ТЗ L75). Rounding (0.1 km, 1 min)
// is done only for display, half-up.

import type { Surface } from '@remiel/contracts';
import { SURFACE_SPEED_KMH } from '@remiel/contracts';

export type Nkm = number;
export type Ns = number;
export type Nano = number;
export interface Ratio { readonly num: bigint; readonly den: bigint }

export const SCALE = 1_000_000_000;
export const SCALE_N = 1_000_000_000n;
export const NS_PER_MIN = 60 * SCALE;
export const NS_PER_SEC = SCALE;

const DEC_RE = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/u;

export interface DecimalParse {
  /** value × 1e9, exact integer (rounded half-up at the 9th decimal if more digits were given). */
  value: Nano;
  /** true if digits beyond the 9th decimal were dropped. */
  rounded: boolean;
}

/**
 * Parse a decimal (JSON number or string) into value × 1e9 exactly. Numbers go through String(x)
 * (shortest round-trip representation, so 0.1 → "0.1"). Returns null for non-finite / non-decimal / unsafe.
 * Accepts a comma decimal separator ("12,5") for tolerant reading.
 */
export function parseNano(x: unknown): DecimalParse | null {
  let s: string;
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) return null;
    s = String(x);
  } else if (typeof x === 'string') {
    s = x.trim().replace(',', '.');
    if (s === '') return null;
  } else if (typeof x === 'bigint') {
    s = x.toString();
  } else return null;
  const m = DEC_RE.exec(s);
  if (!m) return null;
  const negative = m[1] === '-';
  let intPart = m[2] ?? '';
  let frac = m[3] ?? '';
  if (intPart === '' && frac === '') return null;
  if (!m[4] && frac.length <= 9) {
    // Both terms and their sum are exact whenever the final nonnegative integer is safe.
    const value = Number(intPart) * SCALE + Number(frac.padEnd(9, '0'));
    if (!Number.isSafeInteger(value)) return null;
    return { value: negative && value !== 0 ? -value : value, rounded: false };
  }
  let exp = m[4] ? Number(m[4]) : 0;
  if (!Number.isFinite(exp) || Math.abs(exp) > 400) return null;
  // shift decimal point by exp
  let digits = intPart + frac;
  let point = intPart.length + exp; // position of decimal point in digits
  if (point < 0) { digits = '0'.repeat(-point) + digits; point = 0; }
  if (point > digits.length) { digits = digits + '0'.repeat(point - digits.length); }
  intPart = digits.slice(0, point) || '0';
  frac = digits.slice(point);
  let rounded = false;
  let fracKeep = frac.slice(0, 9).padEnd(9, '0');
  const rest = frac.slice(9);
  let v = BigInt(intPart) * SCALE_N + BigInt(fracKeep);
  if (rest.length > 0 && /[1-9]/u.test(rest)) {
    rounded = true;
    if (rest.charCodeAt(0) >= 53 /* '5' */) v += 1n;
  }
  if (negative) v = -v;
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < -BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { value: Number(v), rounded };
}

/** Convenience: parseNano(x)?.value ?? null. */
export function nano(x: unknown): Nano | null {
  if (typeof x === 'number' && Math.abs(x) <= 1024) {
    const scaled = x * SCALE;
    const nearest = Math.round(scaled);
    // At this magnitude, the shortest decimal and the scaled double differ by less
    // than 0.001 nano-units. Leave values near a half-unit to exact decimal parsing.
    if (Math.abs(scaled - nearest) < 0.25) return nearest || 0;
  }
  const p = parseNano(x);
  return p ? p.value : null;
}

/** Canonical exact decimal string of a JSON number or decimal string (for storing raw input), or null. */
export function decimalString(x: unknown): string | null {
  const p = parseNano(x);
  return p ? nanoToDecimalString(p.value) : null;
}

/** Exact decimal string of a Nano value: 90000000000 → "90", 100000000 → "0.1". */
export function nanoToDecimalString(v: Nano): string {
  const neg = v < 0;
  if (Number.isSafeInteger(v)) {
    const abs = Math.abs(v);
    const remainder = abs % SCALE;
    const whole = (abs - remainder) / SCALE;
    const fraction = remainder === 0 ? '' : '.' + String(remainder).padStart(9, '0').replace(/0+$/u, '');
    return (neg ? '-' : '') + whole + fraction;
  }
  const b = BigInt(Math.abs(v));
  const i = b / SCALE_N;
  let f = (b % SCALE_N).toString().padStart(9, '0').replace(/0+$/u, '');
  return (neg ? '-' : '') + i.toString() + (f ? '.' + f : '');
}

/** Nano value to a JS number (for display/evidence only). */
export function nanoToNumber(v: Nano): number {
  return Number(nanoToDecimalString(v));
}

/** 3600 / speed for each surface: drive ns per nkm. */
export const NS_PER_NKM: Readonly<Record<Surface, number>> = Object.freeze({
  asphalt: 3600 / SURFACE_SPEED_KMH.asphalt,
  gravel: 3600 / SURFACE_SPEED_KMH.gravel,
  dirt: 3600 / SURFACE_SPEED_KMH.dirt,
  offroad: 3600 / SURFACE_SPEED_KMH.offroad,
});

/** Exact drive time of an edge in ns (ТЗ L69: 60 × len_km / speed minutes). */
export function driveNs(lenNkm: Nkm, surface: Surface): Ns {
  return lenNkm * NS_PER_NKM[surface];
}

// ── rounding for display (half-up, ТЗ L75) ──

function divRoundHalfUp(a: bigint, b: bigint): bigint {
  // b > 0
  if (a >= 0n) return (a * 2n + b) / (2n * b);
  return -((-a * 2n + b) / (2n * b));
}

/** nkm → km rounded to 0.1 (display). */
export function kmRounded1(nkm: Nkm): number {
  return Number(divRoundHalfUp(BigInt(nkm), 100_000_000n)) / 10;
}
/** ns → whole minutes rounded half-up (display). */
export function minutesRounded(ns: Ns): number {
  return Number(divRoundHalfUp(BigInt(ns), BigInt(NS_PER_MIN)));
}
/** Nano → number rounded to `digits` decimals (display). */
export function nanoRounded(v: Nano, digits: number): number {
  const d = 10n ** BigInt(9 - digits);
  return Number(divRoundHalfUp(BigInt(v), d)) / 10 ** digits;
}

// ── exact rationals ──

function gcd(a: bigint, b: bigint): bigint {
  if (a < 0n) a = -a;
  if (b < 0n) b = -b;
  while (b !== 0n) { const t = a % b; a = b; b = t; }
  return a;
}
export function ratio(num: bigint | number, den: bigint | number = 1n): Ratio {
  let n = BigInt(num);
  let d = BigInt(den);
  if (d === 0n) throw new RangeError('ratio: zero denominator');
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d) || 1n;
  return { num: n / g, den: d / g };
}
export function ratioMul(a: Ratio, b: Ratio): Ratio { return ratio(a.num * b.num, a.den * b.den); }
export function ratioDiv(a: Ratio, b: Ratio): Ratio { return ratio(a.num * b.den, a.den * b.num); }
export function ratioAdd(a: Ratio, b: Ratio): Ratio { return ratio(a.num * b.den + b.num * a.den, a.den * b.den); }
/** -1 | 0 | 1 */
export function ratioCmp(a: Ratio, b: Ratio): -1 | 0 | 1 {
  const l = a.num * b.den;
  const r = b.num * a.den;
  return l < r ? -1 : l > r ? 1 : 0;
}
export function ratioFromNano(v: Nano): Ratio { return ratio(BigInt(v), SCALE_N); }
/** Approximate number (display only). */
export function ratioToNumber(r: Ratio): number { return Number(r.num) / Number(r.den); }
/** Rounded to `digits` decimals, half-up (display). */
export function ratioRounded(r: Ratio, digits: number): number {
  const m = 10n ** BigInt(digits);
  return Number(divRoundHalfUp(r.num * m, r.den)) / 10 ** digits;
}

/** a > p/q · b, exactly, for integers (e.g. fuel_gap: interval > 4/5 · range ⇔ 5·interval > 4·range). */
export function gtFraction(a: bigint | number, p: bigint | number, q: bigint | number, b: Ratio): boolean {
  // a > (p/q)·(b.num/b.den)  ⇔  a·q·b.den > p·b.num   (q, b.den > 0)
  return BigInt(a) * BigInt(q) * b.den > BigInt(p) * b.num;
}

// ── threshold constants (ТЗ §4.5), exact ──
export const KM = SCALE; // 1 km in nkm
export const THRESH = Object.freeze({
  /** fuel_gap: interval > 80 % of range (L80). */
  fuelGapNum: 4, fuelGapDen: 5,
  /** no_coverage_long: > 100 km (L82). */
  noCoverageNkm: 100 * SCALE,
  /** no_coverage_long: > 120 min (L82). */
  noCoverageNs: 120 * NS_PER_MIN,
  /** sor_wet: rain > 5 mm (L84). */
  sorRainNano: 5 * SCALE,
  /** heat_water: temp > 38 °C (L88). */
  heatTempNano: 38 * SCALE,
  /** heat_water: water < 5 l per person per day (L88). */
  waterPerPersonDayL: 5,
  /** long_drive: > 480 min per day (L94). */
  longDriveNs: 480 * NS_PER_MIN,
  /** wind_dust: gusts > 15 m/s (L96). */
  windGustNano: 15 * SCALE,
  /** cliff_camp: < 30 m (L98). */
  cliffNano: 30 * SCALE,
});

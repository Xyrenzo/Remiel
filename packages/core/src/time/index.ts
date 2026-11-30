// @remiel/core/time — owner: CORE (S1). ISO instants, +05:00 formatting, instants relative to a trip origin.
// ТЗ L139: times carry the UTC+5 offset. ТЗ L69: arrival includes stops; drive time per day without stops,
// across midnight. ТЗ L70: strict (sunset, sunrise) comparison.

import type { IsoDateTime } from '@remiel/contracts';
import type { Ns } from '../num/index.ts';
import type { Instant, NightWindowEval, TimeOrigin } from '../model/types.ts';

/** UTC+5 (Aqtau), minutes. Output offset for all ISO strings (ТЗ L139). */
export const TZ_OFFSET_MIN = 300;
const NS_PER_MS = 1_000_000;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/u;

export interface ParsedInstant {
  /** Epoch milliseconds (sub-ms digits are kept in `sub_ns`). */
  epoch_ms: number;
  /** Extra nanoseconds below the millisecond (0..999999). */
  sub_ns: number;
  /** true if the string had no offset and +05:00 was assumed. */
  assumed_offset: boolean;
  /** Offset in minutes as given (or assumed). */
  offset_min: number;
}

/** Parse an ISO-8601 local date-time with offset. Returns null if invalid. No offset → +05:00 assumed. */
export function parseIso(s: unknown): ParsedInstant | null {
  if (typeof s !== 'string') return null;
  const m = ISO_RE.exec(s.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
  const sec = m[6] ? Number(m[6]) : 0;
  const fracStr = (m[7] ?? '').padEnd(9, '0');
  const ms = Number(fracStr.slice(0, 3));
  const subNs = Number(fracStr.slice(3, 9));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59 || sec > 60) return null;
  let offset = TZ_OFFSET_MIN;
  let assumed = true;
  const tz = m[8];
  if (tz) {
    assumed = false;
    if (tz === 'Z') offset = 0;
    else {
      const sign = tz[0] === '-' ? -1 : 1;
      const digits = tz.slice(1).replace(':', '');
      const oh = Number(digits.slice(0, 2));
      const om = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
      if (oh > 14 || om > 59) return null;
      offset = sign * (oh * 60 + om);
    }
  }
  const utc = Date.UTC(y, mo - 1, d, h, mi, sec, ms);
  // reject overflowed dates (e.g. 2026-02-31)
  const chk = new Date(Date.UTC(y, mo - 1, d));
  if (chk.getUTCFullYear() !== y || chk.getUTCMonth() !== mo - 1 || chk.getUTCDate() !== d) return null;
  return { epoch_ms: utc - offset * 60_000, sub_ns: subNs, assumed_offset: assumed, offset_min: offset };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Format epoch ms (+ optional sub-ms ns) as ISO with +05:00. Seconds always shown; fractions only if non-zero. */
export function formatIso(epochMs: number, subNs = 0): IsoDateTime {
  const local = new Date(epochMs + TZ_OFFSET_MIN * 60_000);
  const base = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}`;
  const msPart = local.getUTCMilliseconds();
  let frac = '';
  if (msPart !== 0 || subNs !== 0) frac = '.' + (pad(msPart, 3) + pad(subNs, 6)).replace(/0+$/u, '');
  return `${base}${frac}+05:00`;
}

/** HH:MM in UTC+5 (display, rounded to the minute half-up; ТЗ L75). */
export function formatHm(epochMs: number, subNs = 0): string {
  const totalNs = BigInt(epochMs) * 1_000_000n + BigInt(subNs) + BigInt(TZ_OFFSET_MIN) * 60_000_000_000n;
  const minNs = 60_000_000_000n;
  const mins = (totalNs * 2n + minNs) / (2n * minNs); // half-up
  const dayMin = Number(((mins % 1440n) + 1440n) % 1440n);
  return `${pad(Math.floor(dayMin / 60))}:${pad(dayMin % 60)}`;
}

export function makeOrigin(p: ParsedInstant): TimeOrigin {
  return { epoch_ms: p.epoch_ms, iso: formatIso(p.epoch_ms, p.sub_ns) };
}

/** Offset (ns) of a parsed instant from the origin. Exact for |Δ| < ~104 days. */
export function offsetNs(origin: TimeOrigin, p: ParsedInstant): Ns {
  return (p.epoch_ms - origin.epoch_ms) * NS_PER_MS + p.sub_ns;
}

/** Instant at `t` ns after origin. */
export function instantAt(origin: TimeOrigin, t: Ns): Instant {
  const ms = Math.floor(t / NS_PER_MS);
  const sub = t - ms * NS_PER_MS;
  return { t, iso: formatIso(origin.epoch_ms + ms, sub) };
}

/** Epoch ms of an Instant (display; floor to ms). */
export function instantEpochMs(origin: TimeOrigin, i: Instant): number {
  return origin.epoch_ms + Math.floor(i.t / NS_PER_MS);
}

/** HH:MM display of an instant (UTC+5, minute half-up). */
export function instantHm(origin: TimeOrigin, i: Instant): string {
  const ms = Math.floor(i.t / NS_PER_MS);
  return formatHm(origin.epoch_ms + ms, i.t - ms * NS_PER_MS);
}

/** ТЗ L69–L70: strictly between sunset and next sunrise. Exactly at either bound → false. */
export function strictlyInside(t: Ns, w: NightWindowEval): boolean {
  return w.sunset.t < t && t < w.next_sunrise.t;
}

/** Local (UTC+5) calendar date parts of an epoch ms. */
export function localDate(epochMs: number): { y: number; m: number; d: number } {
  const local = new Date(epochMs + TZ_OFFSET_MIN * 60_000);
  return { y: local.getUTCFullYear(), m: local.getUTCMonth() + 1, d: local.getUTCDate() };
}

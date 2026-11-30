// Tolerant-reader helpers (CORE). Pure; collect warnings/issues into a context object.
import type { CoreWarning, JsonValue } from '@remiel/contracts';
import type { InputIssue } from '../model/types.ts';
import { decimalString } from '../num/index.ts';

export interface Ctx {
  warnings: CoreWarning[];
  issues: InputIssue[];
  defaulted: string[];
}
export function newCtx(): Ctx { return { warnings: [], issues: [], defaulted: [] }; }

export function warn(ctx: Ctx, code: string, path: string, message: string): void {
  ctx.warnings.push({ code, path, message });
}
export function issue(ctx: Ctx, path: string, kind: InputIssue['kind'], message?: string): void {
  if (ctx.issues.some((i) => i.path === path)) return;
  ctx.issues.push({ path, kind, message: message ?? `${path}: ${kind}` });
}

export type Obj = Record<string, unknown>;
export function isObj(x: unknown): x is Obj {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Normalise a key for synonym lookup: lower-case, strip non-alphanumerics. */
export function normKey(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9а-яёәіңғүұқөһ]/gu, '');
}

/**
 * Find the first present key among synonyms (exact first, then normalised). Records which raw key was used.
 * Returns { found: false } if none present. `null` values count as present (so callers can flag kind 'null').
 */
export function pick(o: Obj, names: readonly string[], used?: Set<string>): { found: boolean; key: string | null; value: unknown } {
  for (const n of names) {
    if (Object.prototype.hasOwnProperty.call(o, n)) { used?.add(n); return { found: true, key: n, value: o[n] }; }
  }
  const norm = new Map<string, string>();
  for (const k of Object.keys(o)) norm.set(normKey(k), k);
  for (const n of names) {
    const k = norm.get(normKey(n));
    if (k !== undefined) { used?.add(k); return { found: true, key: k, value: o[k] }; }
  }
  return { found: false, key: null, value: undefined };
}

export function idString(x: unknown): string | null {
  if (typeof x === 'string') { const t = x.trim(); return t === '' ? null : t; }
  if (typeof x === 'number' && Number.isFinite(x)) return String(x);
  if (typeof x === 'bigint') return x.toString();
  return null;
}

/** Tolerant boolean: true/false, "true"/"false"/"yes"/"no"/"1"/"0"/"да"/"нет", 1/0. undefined if not parseable. */
export function toBool(x: unknown): boolean | undefined {
  if (typeof x === 'boolean') return x;
  if (typeof x === 'number') return x === 1 ? true : x === 0 ? false : undefined;
  if (typeof x === 'string') {
    const s = x.trim().toLowerCase();
    if (['true', 'yes', 'y', '1', 'да', 'иә', 't'].includes(s)) return true;
    if (['false', 'no', 'n', '0', 'нет', 'жоқ', 'f', ''].includes(s)) return false;
  }
  return undefined;
}

/** Positive integer (count) from number or numeric string. */
export function toCount(x: unknown, min = 0): number | null {
  const n = typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x.trim()) : NaN;
  if (!Number.isInteger(n) || n < min || !Number.isSafeInteger(n)) return null;
  return n;
}

/** Exact non-negative decimal string, or null. */
export function toDecimal(x: unknown, allowNegative = false): string | null {
  const s = decimalString(x);
  if (s === null) return null;
  if (!allowNegative && s.startsWith('-')) return null;
  return s;
}

export function toJson(x: unknown): JsonValue {
  if (x === null || typeof x === 'string' || typeof x === 'boolean') return x;
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (Array.isArray(x)) return x.map(toJson);
  if (isObj(x)) {
    const o: Record<string, JsonValue> = {};
    for (const [k, v] of Object.entries(x)) o[k] = toJson(v);
    return o;
  }
  return null;
}

/** Report keys of `o` not in `used` as unknown_key warnings (sorted for determinism). */
export function reportUnknownKeys(ctx: Ctx, o: Obj, used: Set<string>, path: string): Record<string, JsonValue> {
  const extra: Record<string, JsonValue> = {};
  for (const k of Object.keys(o).sort()) {
    if (used.has(k)) continue;
    extra[k] = toJson(o[k]);
    warn(ctx, 'unknown_key', path ? `${path}.${k}` : k, `ignored unknown key "${k}"`);
  }
  return extra;
}

/** Ordinal compare by Unicode code points (DEF-02, ADR-003). */
export function cmpOrdinal(a: string, b: string): number {
  if (a === b) return 0;
  const ia = a[Symbol.iterator]();
  const ib = b[Symbol.iterator]();
  for (;;) {
    const x = ia.next();
    const y = ib.next();
    if (x.done) return y.done ? 0 : -1;
    if (y.done) return 1;
    const cx = x.value.codePointAt(0)!;
    const cy = y.value.codePointAt(0)!;
    if (cx !== cy) return cx < cy ? -1 : 1;
  }
}

/** Deterministic JSON stringify with sorted object keys (for hashing / canonical comparisons). */
export function stableStringify(x: unknown): string {
  if (x === null || typeof x !== 'object') return JSON.stringify(x) ?? 'null';
  if (Array.isArray(x)) return `[${x.map(stableStringify).join(',')}]`;
  const keys = Object.keys(x as Obj).filter((k) => (x as Obj)[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((x as Obj)[k])}`).join(',')}}`;
}

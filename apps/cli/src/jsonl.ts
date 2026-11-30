// Pure JSONL helpers (no node: imports) — shared by the CLI and the headless/mobile API. Owner: CORE (S1).
export interface InputLine {
  /** 1-based line number (or array index + 1). */
  line: number;
  ok: boolean;
  value: unknown;
  error?: string;
  raw?: string;
}

/** Parse JSONL; if the whole file is one JSON array/object, accept that too. */
export function parseJsonl(text: string): InputLine[] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed) as unknown;
      if (Array.isArray(arr)) return arr.map((value, i) => ({ line: i + 1, ok: true, value }));
    } catch { /* fall through to line mode */ }
  }
  const lines = text.split(/\r?\n/u);
  const out: InputLine[] = [];
  // pretty-printed single object
  if (trimmed.startsWith('{') && lines.filter((l) => l.trim()).length > 1) {
    try { return [{ line: 1, ok: true, value: JSON.parse(trimmed) }]; } catch { /* line mode */ }
  }
  lines.forEach((l, i) => {
    const s = l.trim();
    if (!s || s.startsWith('//') || s.startsWith('#')) return;
    try { out.push({ line: i + 1, ok: true, value: JSON.parse(s) }); }
    catch (e) { out.push({ line: i + 1, ok: false, value: null, error: (e as Error).message, raw: s.slice(0, 200) }); }
  });
  return out;
}

/** Re-order the top-level keys; unknown keys are dropped. */
export function ordered<T extends object>(rec: T, order: readonly (keyof T)[]): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k of order) if ((rec as Record<string, unknown>)[k as string] !== undefined) o[k as string] = (rec as Record<string, unknown>)[k as string];
  return o;
}

export function toJsonl(rows: readonly unknown[]): string {
  return rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
}


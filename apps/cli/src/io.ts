// I/O helpers for the safetrip CLI. Owner: CORE (S1).
// Tolerant JSONL reader (BOM, CRLF, blank lines, a whole JSON array / single object, per-line parse errors),
// byte-deterministic writer (fixed key order, "\n" line ends, UTF-8 without BOM, atomic rename).
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export { ordered, parseJsonl, toJsonl, type InputLine } from './jsonl.ts';

export function readText(path: string): string {
  let t = readFileSync(path, 'utf8');
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  return t;
}

export function writeAtomic(path: string, text: string): void {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, text, { encoding: 'utf8' });
  renameSync(tmp, path);
}

/** Repository / install root: REMIEL_ROOT (Docker /app) or REMIEL_HOME, else nearest ancestor of cwd or of this file with config/features.json. */
export function findRoot(): string {
  for (const k of ['REMIEL_ROOT', 'REMIEL_HOME']) {
    const env = process.env[k];
    if (env && existsSync(join(env, 'config'))) return resolve(env);
  }
  for (const start of [process.cwd(), dirname(fileURLToPath(import.meta.url))]) {
    let d = resolve(start);
    for (;;) {
      if (existsSync(join(d, 'config', 'features.json'))) return d;
      const p = dirname(d);
      if (p === d) break;
      d = p;
    }
  }
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
}

export function readJsonIf(path: string): unknown {
  if (!existsSync(path)) return undefined;
  try { return JSON.parse(readText(path)); } catch { return undefined; }
}

/** Data directory: REMIEL_DATA_DIR (Docker /app/data) or <root>/data. */
export function dataDir(root: string): string {
  const d = process.env['REMIEL_DATA_DIR'];
  return d && existsSync(d) ? resolve(d) : join(root, 'data');
}

/** Model directories to search (REMIEL_MODELS_DIR, <root>/models, <root>/.cache/models, shared main-repo cache). */
export function modelDirs(root: string): string[] {
  const out: string[] = [];
  const env = process.env['REMIEL_MODELS_DIR'];
  if (env) out.push(resolve(env));
  out.push(join(root, 'models'), join(root, '.cache', 'models'));
  return out.filter((d) => existsSync(d));
}

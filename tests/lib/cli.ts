// Black-box access to the `safetrip` CLI. QA never imports CLI internals.
// Resolution order:
//   1. SAFETRIP_CLI='["docker","run",...,"safetrip"]' (JSON array) or a space separated command
//   2. apps/cli/package.json -> bin.safetrip, run with the current node
// Without either, the suites skip (and say so) instead of passing silently.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function cliCommand(): string[] | null {
  const env = process.env['SAFETRIP_CLI'];
  if (env) return env.trim().startsWith('[') ? (JSON.parse(env) as string[]) : env.trim().split(/\s+/);
  const pkgPath = join(ROOT, 'apps', 'cli', 'package.json');
  if (!existsSync(pkgPath)) return null;
  const bin = (JSON.parse(readFileSync(pkgPath, 'utf8')) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === 'string' ? bin : bin?.['safetrip'];
  if (!rel) return null;
  const file = join(ROOT, 'apps', 'cli', rel);
  return existsSync(file) ? [process.execPath, file] : null;
}

export const SKIP = cliCommand() ? false : 'safetrip CLI not available (set SAFETRIP_CLI or publish apps/cli)';

export interface Run {
  status: number | null;
  stderr: string;
  /** Text of --out; '' when the file was not written. */
  out: string;
  rows: Record<string, any>[];
  calcOut: string;
  calcRows: Record<string, any>[];
  ms: number;
}

export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'safetrip-qa-'));
}

export interface RunOptions {
  env?: Record<string, string>;
  trips?: string;
  kb?: string;
  /** Make every network API of the Node process throw (offline requirement, ТЗ §8). */
  blockNetwork?: boolean;
}

export function runCli(
  command: 'assess' | 'ask',
  input: string,
  graph: string | null,
  options: RunOptions = {},
): Run {
  const cli = cliCommand();
  if (!cli) throw new Error('no CLI');
  const directory = tempDir();
  const out = join(directory, `${command}.jsonl`);
  const args = [command, command === 'assess' ? '--trips' : '--questions', input];
  if (graph) args.push('--graph', graph);
  if (options.trips) args.push('--trips', options.trips);
  if (options.kb) args.push('--kb', options.kb);
  args.push('--out', out);
  const env: Record<string, string> = { ...(process.env as Record<string, string>), ...options.env };
  if (options.blockNetwork) {
    const guard = pathToFileURL(join(ROOT, 'tests', 'lib', 'no-network.mjs')).href;
    env['NODE_OPTIONS'] = `${env['NODE_OPTIONS'] ?? ''} --import=${guard}`.trim();
  }
  try {
    const started = process.hrtime.bigint();
    const result = spawnSync(cli[0] as string, [...cli.slice(1), ...args], {
      cwd: ROOT, env, encoding: 'utf8', timeout: 600_000, maxBuffer: 64 * 1024 * 1024,
    });
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const text = existsSync(out) ? readFileSync(out, 'utf8') : '';
    const side = `${out}.calc.jsonl`;
    const calcOut = existsSync(side) ? readFileSync(side, 'utf8') : '';
    return { status: result.status, stderr: result.stderr ?? '', out: text,
      rows: parseJsonl(text), calcOut, calcRows: parseJsonl(calcOut), ms };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function parseJsonl(text: string): Record<string, any>[] {
  return text.split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Record<string, any>);
}

export function readJsonl(path: string): Record<string, any>[] {
  return parseJsonl(readFileSync(path, 'utf8'));
}

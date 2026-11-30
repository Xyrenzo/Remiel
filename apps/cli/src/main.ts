#!/usr/bin/env node
// safetrip (alias remiel) — offline competition CLI (ТЗ §6). Owner: CORE (S1).
//   safetrip assess --trips <trips.jsonl> [--graph <roads.geojson>] --out <assess.jsonl>
//   safetrip ask    --questions <qa.jsonl> [--trips <trips.jsonl>] [--graph <g>] --out <answers.jsonl>
//   safetrip sos    --description <text> [--coordinates lon,lat] [--people n] [--vehicle v] [--water-l l]
//                   [--checkin-at iso] [--lang kk|ru|en] [--trip-id id] [--input req.json] [--out file]
// No network; deterministic output (same input → same bytes).
import type { Flags } from './commands.ts';

const VERSION = '0.1.0';
const USAGE = `safetrip ${VERSION} — Remiel offline trip-risk assistant (SafeTrip Mangystau)

Usage:
  safetrip assess --trips <trips.jsonl> [--graph <roads.geojson>] --out <assess.jsonl>
  safetrip ask --questions <qa.jsonl> [--trips <trips.jsonl>] [--graph <roads.geojson>] --out <answers.jsonl>
  safetrip sos --description <text> [--coordinates <lon,lat>] [--people <n>] [--vehicle <text>]
               [--water-l <litres>] [--checkin-at <iso>] [--lang kk|ru|en] [--trip-id <id>] [--input <req.json>] [--out <file>]

Default graph: geo/roads.geojson (cwd, then install root). Calc records go to <out>.calc.jsonl.
`;

function parseArgs(argv: string[]): { cmd: string | null; flags: Flags } {
  const flags: Flags = {};
  let cmd: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = (eq > 0 ? a.slice(2, eq) : a.slice(2)).replace(/_/gu, '-');
      let val: string | true = true;
      if (eq > 0) val = a.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) val = argv[++i]!;
      flags[key] = val;
    } else if (cmd === null) cmd = a;
    else (flags['_'] = flags['_'] ? `${flags['_']} ${a}` : a);
  }
  return { cmd, flags };
}

async function main(): Promise<number> {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  if (flags['version']) { process.stdout.write(`${VERSION}\n`); return 0; }
  if (!cmd || flags['help'] || cmd === 'help') { process.stdout.write(USAGE); return cmd ? 0 : 2; }
  try {
    switch (cmd) {
      case 'assess': return (await import('./commands.ts')).runAssess(flags);
      case 'ask': return await (await import('./commands.ts')).runAsk(flags);
      case 'sos': return (await import('./commands.ts')).runSos(flags);
      default:
        process.stderr.write(`safetrip: unknown command "${cmd}"\n\n${USAGE}`);
        return 2;
    }
  } catch (e) {
    process.stderr.write(`safetrip ${cmd}: ${(e as Error).message}\n`);
    return 1;
  }
}

process.exitCode = await main();

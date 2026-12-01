import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PSP_DEFAULT_GRACE_S, PSP_MAX_GRACE_S, PSP_MIN_GRACE_S } from '@remiel/contracts/psp';
import { DETOUR_LIMIT_MIN, loadGraphReachability } from './graph-reachability.ts';
import { createPspServer } from './http.ts';
import { PspService } from './service.ts';

function secret(name: string): string {
  const value = process.env[name];
  if (!value || !/^[0-9a-f]{64}$/.test(value)) throw new Error(`${name} must contain 32 random bytes encoded as lowercase hex`);
  return value;
}

function envInteger(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

const dbPath = resolve(process.env.PSP_DB_PATH ?? 'psp.sqlite');
const host = process.env.PSP_HOST ?? '127.0.0.1';
const port = envInteger('PSP_PORT', 8787, 1, 65_535);
const graphPath = process.env.PSP_GRAPH_PATH;
if (process.env.PSP_SYNTHETIC_ZONE !== undefined) {
  console.warn('PSP_SYNTHETIC_ZONE was removed and is ignored; for the fictional graph set PSP_GRAPH_PATH=data/trips_graphs/synthetic.geojson');
}
const serviceKey = secret('PSP_SECRET');
const operatorToken = secret('PSP_OPERATOR_TOKEN');
if (serviceKey === operatorToken) throw new Error('PSP_SECRET and PSP_OPERATOR_TOKEN must differ');
const detourLimitMin = envInteger('PSP_DETOUR_LIMIT_MIN', DETOUR_LIMIT_MIN, 1, 120);
const graph = graphPath ? loadGraphReachability(resolve(graphPath), detourLimitMin) : undefined;
console.log(graph
  ? `PSP zone graph: ${graph.info.edges} edges, ${graph.info.synthetic ? 'SYNTHETIC' : 'not marked synthetic'}, ${graph.info.source}`
  : 'PSP zone graph: not configured, search zones are reported as graph_unavailable');

mkdirSync(dirname(dbPath), { recursive: true });
const service = new PspService({
  dbPath, secret: serviceKey, operatorToken,
  completedRetentionSeconds: envInteger('PSP_COMPLETED_RETENTION_S', 7 * 86_400, 1, 30 * 86_400),
  alertRetentionSeconds: envInteger('PSP_ALERT_RETENTION_S', 30 * 86_400, 1, 90 * 86_400),
  defaultGraceSeconds: envInteger('PSP_DEFAULT_GRACE_S', PSP_DEFAULT_GRACE_S, PSP_MIN_GRACE_S, PSP_MAX_GRACE_S),
  reachable: graph?.reachability,
});
const server = createPspServer(service, envInteger('PSP_WATCHDOG_INTERVAL_MS', 10_000, 10, 30_000));
server.on('error', error => {
  console.error('PSP listener failed', (error as NodeJS.ErrnoException).code ?? error.name);
  server.close(() => service.close());
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log(`PSP simulator listening on ${host}:${port}`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => service.close()));
}

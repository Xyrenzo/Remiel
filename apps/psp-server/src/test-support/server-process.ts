import type { AddressInfo } from 'node:net';
import { createPspServer } from '../http.ts';
import { PspService } from '../service.ts';
import { syntheticReachability } from '../zone.ts';

const [dbPath, secret, operatorToken, initialTime] = process.argv.slice(2);
if (!dbPath || !secret || !operatorToken || !initialTime) throw new Error('Missing test process arguments');

let now = Number(initialTime);
const service = new PspService({
  dbPath, secret, operatorToken, now: () => now, reachable: syntheticReachability,
  defaultGraceSeconds: 3_600, completedRetentionSeconds: 7 * 86_400, alertRetentionSeconds: 30 * 86_400,
});
const server = createPspServer(service, 10);
process.on('message', message => {
  if (typeof message === 'number') now = message;
});
process.on('disconnect', () => server.close(() => service.close()));
server.listen(0, '127.0.0.1', () => {
  process.send?.({ port: (server.address() as AddressInfo).port });
});

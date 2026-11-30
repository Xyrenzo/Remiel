import { setImmediate } from 'node:timers/promises';
import { SqlitePspJournal } from '../psp-client/sqlite.ts';
import { fetchPspTransport, PspClient, type PspHttpRequest, type PspHttpResponse } from '../psp-client/index.ts';
import { clock, epoch, plan, tripId } from './fixtures.ts';

const journal = new SqlitePspJournal(process.argv[2]!);
const transport = fetchPspTransport(process.argv[3]!);
const resume = process.argv[4] === 'resume';
const exchanges: { request: PspHttpRequest; response: PspHttpResponse }[] = [];
let pending: Promise<PspHttpResponse>[] = [];
let holdReply = false;
let now = resume ? { wall_ms: epoch + 60_000, mono_ms: 1 } : clock();
const client = new PspClient({
  journal, now: () => now, onEffect() {}, onError(error) { throw error; },
  send(request) {
    const task = transport(request).then(async response => {
      exchanges.push({ request, response });
      if (holdReply) {
        process.send!({ state: client.state, request, response });
        // The server has committed the ping, but the client never receives its ACK.
        return new Promise<PspHttpResponse>(() => {});
      }
      return response;
    });
    pending.push(task);
    return task;
  },
});

async function settle() {
  while (pending.length) {
    const batch = pending;
    pending = [];
    await Promise.all(batch);
    await setImmediate();
  }
}

if (resume) {
  const restored = client.state;
  client.restore();
  await settle();
  const outbox = journal.read(tripId, { kind: 'pings', after_seq: 0, up_to_seq: client.state.seq, max_batch: 100 });
  journal.close();
  process.send!({ restored, state: client.state, exchanges, outbox }, () => process.disconnect!());
} else {
  client.dispatch({ kind: 'user', cmd: { kind: 'activate', plan } });
  await settle();
  client.dispatch({ kind: 'user', cmd: { kind: 'extend', eta_offset_s: 300 } });
  await settle();
  holdReply = true;
  now = clock(client.state.next_ping_mono_ms);
  client.dispatch({ kind: 'tick' });
  // Keep the process alive until the parent kills it.
  process.on('disconnect', () => journal.close());
}

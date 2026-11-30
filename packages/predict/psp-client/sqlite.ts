import { DatabaseSync } from 'node:sqlite';
import type { AgentOutboxItem, AgentRequest, AgentState } from '@remiel/contracts/psp-agent';
import type { PspJournal, PspOutboxMutation } from './index.ts';

type Key = { channel: 'register' | 'control' | 'pings'; ordinal: number };

function key(item: AgentOutboxItem): Key {
  if (item.kind === 'register') return { channel: 'register', ordinal: 0 };
  if (item.kind === 'control') return { channel: 'control', ordinal: item.control_id };
  return { channel: 'pings', ordinal: item.seq };
}

/** Local simulator and integration-test storage. Android owns its equivalent SQLite adapter. */
export class SqlitePspJournal implements PspJournal {
  #db: DatabaseSync;

  constructor(filename: string) {
    this.#db = new DatabaseSync(filename);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS agent_events (
        id INTEGER PRIMARY KEY,
        event TEXT NOT NULL,
        wall_ms INTEGER NOT NULL,
        trip_id TEXT
      );
      CREATE TABLE IF NOT EXISTS agent_checkpoint (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        journal_id INTEGER NOT NULL REFERENCES agent_events(id),
        state_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS agent_outbox (
        trip_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        item_json TEXT NOT NULL,
        PRIMARY KEY (trip_id, channel, ordinal)
      );
    `);
  }

  close(): void {
    this.#db.close();
  }

  load(): AgentState | null {
    const row = this.#db.prepare(`
      SELECT c.state_json FROM agent_checkpoint c
      JOIN agent_events e ON e.id = c.journal_id
      WHERE e.id = (SELECT MAX(id) FROM agent_events)
    `).get();
    if (!row) {
      if (this.#db.prepare('SELECT 1 FROM agent_events LIMIT 1').get()) throw new Error('PSP journal checkpoint is missing');
      return null;
    }
    const state = JSON.parse(row.state_json as string) as AgentState;
    if (state.version !== 1) throw new Error('Unsupported PSP journal version');
    return state;
  }

  commit(state: AgentState, save: Parameters<PspJournal['commit']>[1], mutations: readonly PspOutboxMutation[]): void {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const { lastInsertRowid } = this.#db.prepare(
        'INSERT INTO agent_events (event, wall_ms, trip_id) VALUES (?, ?, ?)',
      ).run(save.event, save.at_wall_ms, state.trip_id);
      for (const mutation of mutations) this.#mutate(mutation);
      this.#db.prepare(`
        INSERT INTO agent_checkpoint VALUES (1, ?, ?)
        ON CONFLICT (singleton) DO UPDATE SET journal_id=excluded.journal_id, state_json=excluded.state_json
      `).run(lastInsertRowid, JSON.stringify(state));
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  read(tripId: string, request: AgentRequest): readonly AgentOutboxItem[] {
    if (request.kind === 'status') return [];
    const rows = request.kind === 'pings'
      ? this.#db.prepare(`
        SELECT item_json FROM agent_outbox WHERE trip_id=? AND channel='pings' AND ordinal>? AND ordinal<=?
        ORDER BY ordinal LIMIT ?
      `).all(tripId, request.after_seq, request.up_to_seq, request.max_batch)
      : this.#db.prepare('SELECT item_json FROM agent_outbox WHERE trip_id=? AND channel=? AND ordinal=?')
        .all(tripId, request.kind, request.kind === 'control' ? request.control_id : 0);
    return rows.map(row => JSON.parse(row.item_json as string) as AgentOutboxItem);
  }

  #mutate(mutation: PspOutboxMutation): void {
    if (mutation.kind === 'outbox.enqueue') {
      const { item } = mutation;
      const { channel, ordinal } = key(item);
      const encoded = JSON.stringify(item);
      const inserted = this.#db.prepare('INSERT OR IGNORE INTO agent_outbox VALUES (?, ?, ?, ?)')
        .run(item.trip_id, channel, ordinal, encoded);
      if (!inserted.changes) {
        const existing = this.#db.prepare('SELECT item_json FROM agent_outbox WHERE trip_id=? AND channel=? AND ordinal=?')
          .get(item.trip_id, channel, ordinal);
        if (existing?.item_json !== encoded) throw new Error('PSP outbox identity reused for a different record');
      }
      return;
    }
    const { trip_id, target } = mutation;
    const deleteOne = this.#db.prepare('DELETE FROM agent_outbox WHERE trip_id=? AND channel=? AND ordinal=?');
    if (target.kind === 'pings') {
      this.#db.prepare("DELETE FROM agent_outbox WHERE trip_id=? AND channel='pings' AND ordinal<=?")
        .run(trip_id, target.acked_up_to);
      for (const seq of target.acked_seqs) {
        if (seq > target.acked_up_to) deleteOne.run(trip_id, 'pings', seq);
      }
    } else {
      deleteOne.run(trip_id, target.kind, target.kind === 'control' ? target.control_id : 0);
    }
  }
}

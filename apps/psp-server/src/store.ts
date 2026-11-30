import { DatabaseSync } from 'node:sqlite';
import type { PspAlert, PspCommandAck, PspNotificationKind, PspSimulatedDelivery } from '@remiel/contracts/psp';
import { nextActionAt } from './model.ts';
import type { Trip } from './model.ts';

interface Credentials {
  registration_fingerprint: string;
  token_hash: string;
  pin_verifier: string;
}

interface StoredTrip extends Credentials {
  data: string;
}

interface EventOptions {
  seq?: number;
  requestId?: string;
  fingerprint?: string;
  ack?: PspCommandAck;
  payload?: unknown;
}

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string, secretCheck: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        PRAGMA foreign_keys = ON;
        PRAGMA secure_delete = ON;
        PRAGMA journal_size_limit = 0;

        CREATE TABLE IF NOT EXISTS service_metadata (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS trips (
          trip_id TEXT PRIMARY KEY,
          registration_fingerprint TEXT NOT NULL,
          token_hash TEXT NOT NULL,
          pin_verifier TEXT NOT NULL,
          registration_ack TEXT NOT NULL,
          data TEXT NOT NULL,
          alert_id TEXT UNIQUE,
          alert_raised_at_ms INTEGER,
          next_action_at_ms INTEGER
        ) STRICT;
        CREATE INDEX IF NOT EXISTS trips_watchdog ON trips(next_action_at_ms) WHERE next_action_at_ms IS NOT NULL;
        CREATE INDEX IF NOT EXISTS trips_alerts ON trips(alert_raised_at_ms DESC) WHERE alert_id IS NOT NULL;
        CREATE TABLE IF NOT EXISTS events (
          id INTEGER PRIMARY KEY,
          trip_id TEXT NOT NULL REFERENCES trips(trip_id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          at_ms INTEGER NOT NULL,
          seq INTEGER,
          request_id TEXT,
          fingerprint TEXT,
          ack TEXT,
          UNIQUE(trip_id, seq),
          UNIQUE(trip_id, request_id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS event_payloads (
          event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
          payload TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS simulator_deliveries (
          trip_id TEXT NOT NULL REFERENCES trips(trip_id) ON DELETE CASCADE,
          alert_id TEXT NOT NULL,
          recipient TEXT NOT NULL,
          kind TEXT NOT NULL,
          payload TEXT,
          delivered_at_ms INTEGER,
          PRIMARY KEY(alert_id, recipient, kind)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS simulator_pending ON simulator_deliveries(trip_id) WHERE delivered_at_ms IS NULL;
        CREATE INDEX IF NOT EXISTS simulator_delivered ON simulator_deliveries(delivered_at_ms DESC) WHERE payload IS NOT NULL;
        CREATE TABLE IF NOT EXISTS pin_attempts (
          trip_id TEXT PRIMARY KEY REFERENCES trips(trip_id) ON DELETE CASCADE,
          attempts INTEGER NOT NULL,
          expires_at_ms INTEGER NOT NULL
        ) STRICT;
      `);
      this.transaction(() => {
        this.db.prepare('INSERT OR IGNORE INTO service_metadata VALUES (?, ?)').run('secret_check', secretCheck);
        const stored = this.db.prepare('SELECT value FROM service_metadata WHERE key = ?').get('secret_check');
        if (stored?.value !== secretCheck) throw new Error('PSP_SECRET does not match the database');
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  transaction<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  get(tripId: string): { trip: Trip; credentials: Credentials; registrationAck: string } | undefined {
    const row = this.db.prepare('SELECT * FROM trips WHERE trip_id = ?').get(tripId) as
      | (StoredTrip & { registration_ack: string }) | undefined;
    if (!row) return undefined;
    return { trip: JSON.parse(row.data) as Trip, credentials: row, registrationAck: row.registration_ack };
  }

  create(trip: Trip, credentials: Credentials, registrationAck: string): void {
    this.db.prepare(`
      INSERT INTO trips(trip_id, registration_fingerprint, token_hash, pin_verifier, registration_ack, data, next_action_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(trip.trip_id, credentials.registration_fingerprint, credentials.token_hash, credentials.pin_verifier,
      registrationAck, JSON.stringify(trip), nextActionAt(trip));
  }

  save(trip: Trip): void {
    this.db.prepare(`
      UPDATE trips SET data = ?, alert_id = ?, alert_raised_at_ms = ?, next_action_at_ms = ? WHERE trip_id = ?
    `).run(JSON.stringify(trip), trip.alert?.alert_id ?? null, trip.alert?.raised_at_ms ?? null,
      nextActionAt(trip), trip.trip_id);
  }

  append(tripId: string, kind: string, now: number, options: EventOptions = {}): boolean {
    const row = this.db.prepare(`
      INSERT INTO events(trip_id, kind, at_ms, seq, request_id, fingerprint, ack)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(trip_id, seq) DO NOTHING
    `).run(tripId, kind, now, options.seq ?? null, options.requestId ?? null, options.fingerprint ?? null,
      options.ack ? JSON.stringify(options.ack) : null);
    if (!row.changes) return false;
    if (options.payload !== undefined) {
      this.db.prepare('INSERT INTO event_payloads VALUES (?, ?)').run(row.lastInsertRowid, JSON.stringify(options.payload));
    }
    return true;
  }

  contiguousSequence(tripId: string, acked: number): number {
    const rows = this.db.prepare('SELECT seq FROM events WHERE trip_id = ? AND seq > ? ORDER BY seq').iterate(tripId, acked);
    for (const { seq } of rows) {
      if (seq !== acked + 1) break;
      acked = seq;
    }
    return acked;
  }

  commandAck(tripId: string, requestId: string): { fingerprint: string; ack: PspCommandAck } | undefined {
    const row = this.db.prepare('SELECT fingerprint, ack FROM events WHERE trip_id = ? AND request_id = ?').get(tripId, requestId) as
      | { fingerprint: string; ack: string } | undefined;
    if (row) return { fingerprint: row.fingerprint, ack: JSON.parse(row.ack) as PspCommandAck };
  }

  dueTrips(now: number): string[] {
    return this.db.prepare('SELECT trip_id FROM trips WHERE next_action_at_ms <= ? ORDER BY next_action_at_ms, trip_id')
      .all(now).map(row => String(row.trip_id));
  }

  alertTrips(): Trip[] {
    return this.db.prepare('SELECT data FROM trips WHERE alert_id IS NOT NULL ORDER BY alert_raised_at_ms DESC, trip_id LIMIT 100')
      .all().map(row => JSON.parse(String(row.data)) as Trip);
  }

  enqueue(trip: Trip, kind: PspNotificationKind, alert: PspAlert): void {
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO simulator_deliveries(trip_id, alert_id, recipient, kind, payload) VALUES (?, ?, ?, ?, ?)
    `);
    const payload = JSON.stringify(alert);
    for (const recipient of ['dispatcher', ...trip.contacts]) {
      insert.run(trip.trip_id, alert.alert_id, recipient, kind, payload);
    }
  }

  deliver(now: number): string[] {
    // A simulator delivery is a durable receipt in SQLite. There is no external transport.
    const rows = this.db.prepare(`
      UPDATE simulator_deliveries SET delivered_at_ms = ? WHERE delivered_at_ms IS NULL RETURNING trip_id
    `).all(now);
    return [...new Set(rows.map(row => String(row.trip_id)))];
  }

  deliveries(): PspSimulatedDelivery[] {
    const rows = this.db.prepare(`
      SELECT alert_id, recipient, kind, payload, delivered_at_ms FROM simulator_deliveries
      WHERE delivered_at_ms IS NOT NULL AND payload IS NOT NULL
      ORDER BY delivered_at_ms DESC, rowid DESC LIMIT 100
    `).all() as {
      alert_id: string; recipient: string; kind: PspNotificationKind; payload: string; delivered_at_ms: number;
    }[];
    return rows.map(({ payload, ...row }) => ({ ...row, channel: 'simulator', alert: JSON.parse(payload) as PspAlert }));
  }

  pinAttempts(tripId: string): { attempts: number; expires_at_ms: number } | undefined {
    return this.db.prepare('SELECT attempts, expires_at_ms FROM pin_attempts WHERE trip_id = ?').get(tripId) as
      | { attempts: number; expires_at_ms: number } | undefined;
  }

  savePinAttempts(tripId: string, attempts: number, expiresAt: number): void {
    this.db.prepare(`
      INSERT INTO pin_attempts VALUES (?, ?, ?)
      ON CONFLICT(trip_id) DO UPDATE SET attempts = excluded.attempts, expires_at_ms = excluded.expires_at_ms
    `).run(tripId, attempts, expiresAt);
  }

  clearPinAttempts(tripId: string): void {
    this.db.prepare('DELETE FROM pin_attempts WHERE trip_id = ?').run(tripId);
  }

  redact(tripId: string): void {
    this.db.prepare('DELETE FROM event_payloads WHERE event_id IN (SELECT id FROM events WHERE trip_id = ?)').run(tripId);
    // Preserve delivery keys for deduplication and redact their previous snapshots.
    this.db.prepare('UPDATE simulator_deliveries SET payload = NULL WHERE trip_id = ?').run(tripId);
  }

  purge(tripId: string): void {
    this.db.prepare('DELETE FROM trips WHERE trip_id = ?').run(tripId);
  }

  checkpoint(): void {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  close(): void {
    this.db.close();
  }
}

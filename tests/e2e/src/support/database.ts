import type { BurstManifest } from '@etp/simulator';
import pg from 'pg';
import type { Row } from './rows.js';
import { poll } from './polling.js';
import { settings } from './settings.js';

type Scope = Pick<BurstManifest, 'deviceIds' | 'from' | 'to'>;

const IN_SCOPE = 'device_id = ANY($1) AND time BETWEEN $2 AND $3';
const parameters = ({ deviceIds, from, to }: Scope) => [deviceIds, from, to];

/** A pipeline that stores nothing new for this long is not slow, it is stuck. */
const STALLED_AFTER_MS = 60_000;

export interface Totals {
  stored: number;
  duplicates: number;
}

export class Database {
  private readonly pool = new pg.Pool({ connectionString: settings.databaseUrl, max: 2 });

  constructor() {
    // An idle connection may break while a chaos run restarts services; the next query opens a new one.
    this.pool.on('error', () => undefined);
  }

  async countRows(scope: Scope): Promise<number> {
    const { rows } = await this.pool.query<{ count: string }>(
      `SELECT count(*) FROM readings WHERE ${IN_SCOPE}`,
      parameters(scope),
    );
    return Number(rows[0]!.count);
  }

  async rows(scope: Scope): Promise<Row[]> {
    const { rows } = await this.pool.query<{ device_id: string; metric: string; time: Date; value: number }>(
      `SELECT device_id, metric, time, value FROM readings WHERE ${IN_SCOPE}`,
      parameters(scope),
    );
    return rows.map(({ device_id, metric, time, value }) => ({
      deviceId: device_id,
      metric,
      timeMs: time.getTime(),
      value,
    }));
  }

  /** Rows per timestamp from `fromMs` on. */
  async countByTime(scope: Scope, fromMs: number): Promise<Map<number, number>> {
    const { rows } = await this.pool.query<{ time: Date; count: string }>(
      `SELECT time, count(*) FROM readings WHERE ${IN_SCOPE} GROUP BY time`,
      parameters({ ...scope, from: new Date(fromMs).toISOString() }),
    );
    return new Map(rows.map(({ time, count }) => [time.getTime(), Number(count)]));
  }

  /** When the writer stored the last row of a run, by the clock of the database. */
  async lastStoredAt(scope: Scope): Promise<Date> {
    const { rows } = await this.pool.query<{ last: Date }>(
      `SELECT max(ingested_at) AS last FROM readings WHERE ${IN_SCOPE}`,
      parameters(scope),
    );
    return rows[0]!.last;
  }

  /** Over the whole system and its lifetime; compare two calls. */
  async totals(): Promise<Totals> {
    const { rows } = await this.pool.query<{ stored: string; duplicates: string }>(
      'SELECT stored, duplicates FROM writer_totals',
    );
    return { stored: Number(rows[0]!.stored), duplicates: Number(rows[0]!.duplicates) };
  }

  /** Waits until all rows are there or none have come for a while. */
  async waitForRows(scope: Scope, expected: number, everyMs = 500): Promise<number> {
    let best = -1;
    let lastProgress = Date.now();
    return poll(
      async () => {
        const count = await this.countRows(scope);
        if (count > best) lastProgress = Date.now();
        best = Math.max(best, count);
        return count;
      },
      (count) => count >= expected || Date.now() - lastProgress > STALLED_AFTER_MS,
      { timeoutMs: 30 * 60_000, everyMs },
    );
  }

  close(): Promise<void> {
    return this.pool.end();
  }
}

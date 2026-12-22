import { setTimeout as sleep } from 'node:timers/promises';
import type { ReadingEvent } from '@etp/contracts';
import type { Logger } from '../common/logger.js';
import { Database } from '../database/database.js';
import { hourRanges, refreshAggregates } from '../database/refresh-aggregates.js';
import type { HourRange } from '../database/refresh-aggregates.js';

const DAY_MS = 24 * 60 * 60 * 1_000;
/** The refresh policies reach back 8 days. One day of margin, for the time until the row is stored. */
const COVERED_BY_POLICIES_MS = 7 * DAY_MS;
/**
 * Raw readings are dropped after 90 days, a day at a time. Refreshing such a range would compute it from
 * the replayed readings alone and so erase the aggregates of everything that is no longer there.
 */
const RAW_DATA_IS_COMPLETE_MS = 88 * DAY_MS;

const STORED_TIMEOUT_MS = 120_000;
const STORED_POLL_MS = 500;
const ROWS_PER_QUERY = 5_000;

interface StoredKey {
  deviceId: string;
  metric: string;
  time: string;
}

/** Collects replayed readings that are too old for the refresh policies and brings them into the aggregates. */
export class LateReadings {
  private readonly keys: StoredKey[] = [];

  constructor(
    private readonly databaseUrl: string,
    private readonly logger: Logger,
  ) {}

  add(event: ReadingEvent): void {
    const age = Date.now() - Date.parse(event.ts);
    if (age <= COVERED_BY_POLICIES_MS) return;
    if (age > RAW_DATA_IS_COMPLETE_MS) {
      const { id } = event;
      this.logger.warn({ id }, 'too old for the aggregates, only the raw reading is stored until it expires');
      return;
    }
    // All metrics of an event are stored in one transaction, so one of them stands for the others.
    const [metric] = Object.keys(event.metrics);
    this.keys.push({ deviceId: event.deviceId, metric: metric!, time: event.ts });
  }

  /** Returns the refreshed ranges. Throws if the writer does not store the readings in time. */
  async refresh(): Promise<HourRange[]> {
    if (this.keys.length === 0) return [];
    const ranges = hourRanges(this.keys.map(({ time }) => Date.parse(time)));
    this.logger.info({ readings: this.keys.length }, 'waiting until the writer has stored the old readings');
    await this.waitUntilStored();
    await refreshAggregates(this.databaseUrl, ranges, this.logger);
    return ranges;
  }

  private async waitUntilStored(): Promise<void> {
    const database = new Database(this.databaseUrl, 'etp-replay', 1, this.logger);
    const deadline = Date.now() + STORED_TIMEOUT_MS;
    try {
      let missing = this.keys;
      for (;;) {
        missing = await notStored(database, missing);
        if (missing.length === 0) return;
        if (Date.now() > deadline) {
          throw new Error(
            `${missing.length} replayed readings are not in the database after two minutes. ` +
              'Start the writer or wait for it to catch up, then run the same replay again.',
          );
        }
        await sleep(STORED_POLL_MS);
      }
    } finally {
      await database.close();
    }
  }
}

async function notStored(database: Database, keys: readonly StoredKey[]): Promise<StoredKey[]> {
  const missing: StoredKey[] = [];
  for (let start = 0; start < keys.length; start += ROWS_PER_QUERY) {
    const part = keys.slice(start, start + ROWS_PER_QUERY);
    const rows = await database.rows<{ index: number }>({
      text: `SELECT k.index::int - 1 AS index
               FROM unnest($1::text[], $2::text[], $3::timestamptz[])
                    WITH ORDINALITY AS k (device_id, metric, time, index)
              WHERE NOT EXISTS (SELECT FROM readings r
                                 WHERE r.device_id = k.device_id AND r.metric = k.metric AND r.time = k.time)`,
      values: [part.map((key) => key.deviceId), part.map((key) => key.metric), part.map((key) => key.time)],
    });
    missing.push(...rows.map(({ index }) => part[index]!));
  }
  return missing;
}

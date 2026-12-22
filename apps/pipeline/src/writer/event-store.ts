import { anomalyEventSchema, readingEventSchema } from '@etp/contracts';
import type { AnomalyEvent, ReadingEvent } from '@etp/contracts';
import type { z } from 'zod';
import type { Database } from '../database/database.js';
import { insertAnomalies } from './anomaly-statements.js';
import { latencies, p95, toReadingsBatch } from './readings-batch.js';
import {
  addToTotals,
  insertReadings,
  insertStats,
  upsertDevices,
  upsertLatest,
} from './readings-statements.js';
import type { WriterMetrics } from './writer-metrics.js';

/** Knows how to check and store the events of one topic. `store` may run again with the same events. */
export interface EventStore<T> {
  schema: z.ZodType<T>;
  store(events: readonly T[]): Promise<void>;
}

export class ReadingStore implements EventStore<ReadingEvent> {
  readonly schema = readingEventSchema as z.ZodType<ReadingEvent>;

  constructor(
    private readonly database: Database,
    private readonly metrics: WriterMetrics,
  ) {}

  async store(events: readonly ReadingEvent[]): Promise<void> {
    if (events.length === 0) return;
    const batch = toReadingsBatch(events);
    const { stored, duplicates } = await this.database.transaction(async (client) => {
      const inserted = await client.query(insertReadings(batch.readings));
      const stored = inserted.rowCount ?? 0;
      const duplicates = batch.received - stored;
      await client.query(upsertDevices(batch.devices));
      await client.query(upsertLatest(batch.latest));
      await client.query(insertStats(stored, duplicates, p95(latencies(batch.punctual, Date.now()))));
      // Last, because every writer needs this one row and it stays locked until the commit.
      await client.query(addToTotals(stored, duplicates));
      return { stored, duplicates };
    });
    this.metrics.stored.inc(stored);
    this.metrics.duplicates.inc(duplicates);
    for (const ms of latencies(batch.punctual, Date.now())) this.metrics.endToEndLatency.observe(ms / 1_000);
  }
}

export class AnomalyStore implements EventStore<AnomalyEvent> {
  readonly schema = anomalyEventSchema as z.ZodType<AnomalyEvent>;

  constructor(private readonly database: Database) {}

  async store(events: readonly AnomalyEvent[]): Promise<void> {
    if (events.length > 0) await this.database.rows(insertAnomalies(events));
  }
}

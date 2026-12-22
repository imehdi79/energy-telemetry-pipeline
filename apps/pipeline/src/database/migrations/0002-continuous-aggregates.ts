import type { Migration } from './migration.js';

interface AggregateOptions {
  view: string;
  bucket: string;
  /** Younger buckets are computed from `readings` at query time, so they are complete all the same. */
  endOffset: string;
  schedule: string;
}

/**
 * The refresh window reaches back 8 days because `ingest` accepts readings up to 7 days late. That is
 * cheap: TimescaleDB only recomputes buckets that have changed since the last run.
 */
function createAggregate({ view, bucket, endOffset, schedule }: AggregateOptions): string[] {
  return [
    `CREATE MATERIALIZED VIEW ${view}
       WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
     SELECT time_bucket(INTERVAL '${bucket}', time) AS bucket,
            device_id,
            metric,
            avg(value)   AS avg,
            min(value)   AS min,
            max(value)   AS max,
            count(value) AS count
       FROM readings
      GROUP BY 1, 2, 3
       WITH NO DATA`,
    `SELECT add_continuous_aggregate_policy('${view}',
       start_offset      => INTERVAL '8 days',
       end_offset        => INTERVAL '${endOffset}',
       schedule_interval => INTERVAL '${schedule}')`,
  ];
}

export const continuousAggregates: Migration = {
  id: 2,
  name: 'continuous-aggregates',
  statements: [
    ...createAggregate({
      view: 'readings_1m',
      bucket: '1 minute',
      endOffset: '1 minute',
      schedule: '1 minute',
    }),
    ...createAggregate({ view: 'readings_1h', bucket: '1 hour', endOffset: '1 hour', schedule: '5 minutes' }),
  ],
};

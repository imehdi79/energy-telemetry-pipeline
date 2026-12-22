import type { SqlQuery } from '../database/database.js';
import type { DeviceRow, ReadingRow } from './readings-batch.js';

/** One array per column: the statement text stays the same for every batch size. */
function column<Row, Key extends keyof Row>(rows: readonly Row[], key: Key): Row[Key][] {
  return rows.map((row) => row[key]);
}

export function insertReadings(rows: readonly ReadingRow[]): SqlQuery {
  return {
    text: `INSERT INTO readings (device_id, metric, time, value, received_at)
           SELECT * FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::float8[], $5::timestamptz[])
           ON CONFLICT DO NOTHING`,
    values: [
      column(rows, 'deviceId'),
      column(rows, 'metric'),
      column(rows, 'time'),
      column(rows, 'value'),
      column(rows, 'receivedAt'),
    ],
  };
}

/** Late data may move `first_seen` back, but never `last_seen`, and only the newest event names the site. */
export function upsertDevices(rows: readonly DeviceRow[]): SqlQuery {
  return {
    text: `INSERT INTO devices AS known (device_id, site_id, type, source, first_seen, last_seen)
           SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[],
                                $5::timestamptz[], $6::timestamptz[])
           ON CONFLICT (device_id) DO UPDATE SET
             site_id    = CASE WHEN excluded.last_seen > known.last_seen THEN excluded.site_id ELSE known.site_id END,
             type       = CASE WHEN excluded.last_seen > known.last_seen THEN excluded.type ELSE known.type END,
             source     = CASE WHEN excluded.last_seen > known.last_seen THEN excluded.source ELSE known.source END,
             first_seen = least(known.first_seen, excluded.first_seen),
             last_seen  = greatest(known.last_seen, excluded.last_seen)
           WHERE excluded.last_seen > known.last_seen OR excluded.first_seen < known.first_seen`,
    values: [
      column(rows, 'deviceId'),
      column(rows, 'siteId'),
      column(rows, 'type'),
      column(rows, 'source'),
      column(rows, 'firstSeen'),
      column(rows, 'lastSeen'),
    ],
  };
}

export function upsertLatest(rows: readonly ReadingRow[]): SqlQuery {
  return {
    text: `INSERT INTO latest_readings AS known (device_id, metric, time, value)
           SELECT * FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::float8[])
           ON CONFLICT (device_id, metric) DO UPDATE SET time = excluded.time, value = excluded.value
           WHERE excluded.time > known.time`,
    values: [column(rows, 'deviceId'), column(rows, 'metric'), column(rows, 'time'), column(rows, 'value')],
  };
}

export function insertStats(stored: number, duplicates: number, p95Ms: number | null): SqlQuery {
  return {
    text: 'INSERT INTO writer_stats (stored, duplicates, e2e_p95_ms) VALUES ($1, $2, $3)',
    values: [stored, duplicates, p95Ms],
  };
}

export function addToTotals(stored: number, duplicates: number): SqlQuery {
  return {
    text: 'UPDATE writer_totals SET stored = stored + $1, duplicates = duplicates + $2 WHERE id = 1',
    values: [stored, duplicates],
  };
}

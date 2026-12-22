import type { Metric, Resolution } from '@etp/contracts';
import type { SqlQuery } from '../database/database.js';
import type { AnomaliesQuery, DevicesQuery, TimeRange } from './schemas.js';

/** Collects parameters and hands out their placeholders, so that no value ever ends up in the SQL text. */
class Parameters {
  readonly values: unknown[] = [];

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

function whereClause(conditions: readonly (string | false)[]): string {
  const active = conditions.filter(Boolean);
  return active.length > 0 ? `WHERE ${active.join(' AND ')}` : '';
}

const DEVICE_COLUMNS = `
  d.device_id  AS "deviceId",
  d.site_id    AS "siteId",
  d.type,
  d.source,
  d.first_seen AS "firstSeen",
  d.last_seen  AS "lastSeen",
  (SELECT coalesce(json_agg(json_build_object('metric', l.metric, 'value', l.value,
                                              'epoch', extract(epoch FROM l.time))), '[]')
     FROM latest_readings l
    WHERE l.device_id = d.device_id) AS latest`;

export function devicesQuery({ siteId, type }: DevicesQuery): SqlQuery {
  const parameters = new Parameters();
  const where = whereClause([
    siteId !== undefined && `d.site_id = ${parameters.add(siteId)}`,
    type !== undefined && `d.type = ${parameters.add(type)}`,
  ]);
  return {
    text: `SELECT ${DEVICE_COLUMNS} FROM devices d ${where} ORDER BY d.site_id, d.device_id`,
    values: parameters.values,
  };
}

export function deviceQuery(deviceId: string): SqlQuery {
  return { text: `SELECT ${DEVICE_COLUMNS} FROM devices d WHERE d.device_id = $1`, values: [deviceId] };
}

const AGGREGATES = {
  '1m': { view: 'readings_1m', bucket: '1 minute' },
  '1h': { view: 'readings_1h', bucket: '1 hour' },
} as const;

function aggregateSeries(resolution: '1m' | '1h'): string {
  const { view, bucket } = AGGREGATES[resolution];
  // Rounded down, so the bucket that `from` falls into is part of the answer.
  return `SELECT bucket AS ts, avg, min, max, count::int AS count
            FROM ${view}
           WHERE device_id = $1 AND metric = $2
             AND bucket >= time_bucket(INTERVAL '${bucket}', $3::timestamptz) AND bucket < $4
           ORDER BY bucket`;
}

const SERIES_SQL: Record<Resolution, string> = {
  raw: `SELECT time AS ts, value AS avg, value AS min, value AS max, 1 AS count
          FROM readings
         WHERE device_id = $1 AND metric = $2 AND time >= $3 AND time < $4
         ORDER BY time`,
  '1m': aggregateSeries('1m'),
  '1h': aggregateSeries('1h'),
};

export function seriesQuery(
  deviceId: string,
  metric: Metric,
  resolution: Resolution,
  { from, to }: TimeRange,
): SqlQuery {
  return { text: SERIES_SQL[resolution], values: [deviceId, metric, from, to] };
}

const FLEET_METRICS = {
  gridW: 'active_power_w',
  solarW: 'pv_power_w',
  heatPumpW: 'electrical_power_w',
  evW: 'charging_power_w',
} as const satisfies Record<string, Metric>;

const FLEET_COLUMNS = Object.entries(FLEET_METRICS)
  .map(([name, metric]) => `coalesce(sum(r.avg) FILTER (WHERE r.metric = '${metric}'), 0) AS "${name}"`)
  .join(', ');

export function fleetPowerQuery(
  resolution: '1m' | '1h',
  { from, to }: TimeRange,
  siteId: string | undefined,
): SqlQuery {
  const { view, bucket } = AGGREGATES[resolution];
  const parameters = new Parameters();
  const where = whereClause([
    `r.metric = ANY(${parameters.add(Object.values(FLEET_METRICS))})`,
    `r.bucket >= time_bucket(INTERVAL '${bucket}', ${parameters.add(from)}::timestamptz)`,
    `r.bucket < ${parameters.add(to)}`,
    siteId !== undefined &&
      `r.device_id IN (SELECT device_id FROM devices WHERE site_id = ${parameters.add(siteId)})`,
  ]);
  return {
    text: `SELECT r.bucket AS ts, ${FLEET_COLUMNS} FROM ${view} r ${where} GROUP BY r.bucket ORDER BY r.bucket`,
    values: parameters.values,
  };
}

export function anomaliesQuery({ deviceId, kind, limit }: AnomaliesQuery): SqlQuery {
  const parameters = new Parameters();
  const where = whereClause([
    deviceId !== undefined && `device_id = ${parameters.add(deviceId)}`,
    kind !== undefined && `kind = ${parameters.add(kind)}`,
  ]);
  return {
    text: `SELECT id, site_id AS "siteId", device_id AS "deviceId", metric, kind, severity, time AS ts,
                  value, expected, score, message, detected_at AS "detectedAt"
             FROM anomalies ${where} ORDER BY time DESC, id LIMIT ${parameters.add(limit)}`,
    values: parameters.values,
  };
}

/** Per batch only a p95 is kept, so the overall figure is their mean, weighted by the size of the batch. */
export const WRITER_STATUS_QUERY: SqlQuery = {
  text: `SELECT t.stored::float8     AS stored,
                t.duplicates::float8 AS duplicates,
                w.per_second         AS "ratePerSecond",
                w.p95                AS "endToEndP95Ms"
           FROM writer_totals t
          CROSS JOIN (
            SELECT coalesce(sum(stored), 0)::float8 / 60 AS per_second,
                   sum(e2e_p95_ms * (stored + duplicates))
                     / nullif(sum(stored + duplicates) FILTER (WHERE e2e_p95_ms IS NOT NULL), 0) AS p95
              FROM writer_stats
             WHERE time > now() - INTERVAL '1 minute'
          ) w
          WHERE t.id = 1`,
  values: [],
};

import type { Migration } from './migration.js';

export const initialSchema: Migration = {
  id: 1,
  name: 'initial-schema',
  statements: [
    `CREATE TABLE readings (
       time        timestamptz      NOT NULL,
       device_id   text             NOT NULL,
       metric      text             NOT NULL,
       value       double precision NOT NULL,
       received_at timestamptz      NOT NULL,
       ingested_at timestamptz      NOT NULL DEFAULT now(),
       PRIMARY KEY (device_id, metric, time)
     )`,
    `SELECT create_hypertable('readings', by_range('time', INTERVAL '1 day'))`,

    `CREATE TABLE devices (
       device_id  text        PRIMARY KEY,
       site_id    text        NOT NULL,
       type       text        NOT NULL,
       source     text        NOT NULL,
       first_seen timestamptz NOT NULL,
       last_seen  timestamptz NOT NULL
     )`,
    `CREATE INDEX devices_site_type_idx ON devices (site_id, type)`,

    `CREATE TABLE latest_readings (
       device_id text             NOT NULL,
       metric    text             NOT NULL,
       time      timestamptz      NOT NULL,
       value     double precision NOT NULL,
       PRIMARY KEY (device_id, metric)
     )`,

    `CREATE TABLE anomalies (
       id          uuid             PRIMARY KEY,
       site_id     text             NOT NULL,
       device_id   text             NOT NULL,
       metric      text             NOT NULL,
       kind        text             NOT NULL,
       severity    text             NOT NULL,
       time        timestamptz      NOT NULL,
       value       double precision NOT NULL,
       expected    double precision,
       score       double precision,
       message     text             NOT NULL,
       detected_at timestamptz      NOT NULL
     )`,
    `CREATE INDEX anomalies_time_idx ON anomalies (time DESC, id)`,
    `CREATE INDEX anomalies_device_time_idx ON anomalies (device_id, time DESC)`,

    `CREATE TABLE writer_stats (
       time       timestamptz NOT NULL DEFAULT clock_timestamp(),
       stored     integer     NOT NULL,
       duplicates integer     NOT NULL,
       e2e_p95_ms double precision
     )`,
    `SELECT create_hypertable('writer_stats', by_range('time', INTERVAL '1 day'))`,

    `CREATE TABLE writer_totals (
       id         smallint PRIMARY KEY CHECK (id = 1),
       stored     bigint   NOT NULL,
       duplicates bigint   NOT NULL
     )`,
    `INSERT INTO writer_totals (id, stored, duplicates) VALUES (1, 0, 0)`,
  ],
};

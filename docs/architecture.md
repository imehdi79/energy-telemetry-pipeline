# Architecture

This is the reference for how the parts fit together: topics, tables, endpoints, ports, settings and
metric names. The message and response types themselves live in `packages/contracts`.

```mermaid
flowchart LR
  subgraph site[Sites]
    D[Smart meters, inverters,<br/>heat pumps, chargers]
    E[EnOcean sensors] --> GW[Gateway]
  end
  D -->|JSON, QoS 1| M[(MQTT broker)]
  GW -->|ESP3 telegrams, QoS 1| M
  M -->|shared subscription| I[ingest<br/>validate, decode]
  I -->|telemetry.readings.v1| K[(Kafka)]
  I -->|telemetry.dlq.v1| K
  K --> W[writer]
  K --> P[anomaly<br/>Python]
  P -->|telemetry.anomalies.v1| K
  W --> T[(TimescaleDB)]
  T --> A[api]
  K --> A
  A -->|REST and SSE| UI[dashboard]
```

## Delivery guarantee

Every hop is **at least once**, and the last one is **idempotent**, so each accepted reading is stored
exactly once.

1. Devices publish with QoS 1. `ingest` sends the PUBACK only after Kafka has confirmed the record
   (`acks=all`, idempotent producer). If `ingest` dies first, the broker delivers again: it connects with
   a persistent session and a stable client id.
2. `writer` commits its Kafka offsets only after the database transaction has committed. If it dies in
   between, the batch is read again.
3. `readings` has the primary key `(device_id, metric, time)` and is written with
   `ON CONFLICT DO NOTHING`. The time comes from the device, never from a server, so a repeated message
   always hits the same key.

The MQTT broker is the one hop that acknowledges before the message is on disk. It saves its queue every 5
seconds and on a normal stop. A crash of the broker can lose what it acknowledged in about the last 6 seconds
and had not delivered yet. Crashes of `ingest`, Kafka or `writer` lose nothing, as long as the broker's queue
does not fill up in the meantime.

Messages that can never be processed go to `telemetry.dlq.v1` with a reason and the untouched payload, and
are then acknowledged. A poison message therefore cannot block a partition.

## MQTT

| Topic                                   | Payload                                  |
| --------------------------------------- | ---------------------------------------- |
| `telemetry/v1/{site}/{device}/readings` | `DeviceMessage` (JSON)                   |
| `telemetry/v1/{site}/{gateway}/enocean` | `EnoceanMessage`: one ESP3 packet as hex |

`ingest` subscribes with `$share/ingest/telemetry/v1/+/+/readings` and `.../enocean`. MQTT.js handles the
messages of one connection one after another, waiting for each acknowledgement, so `ingest` opens
`MQTT_CONNECTIONS` connections and lets the producer batch across them. The broker keeps a session for 24
hours, so an instance that comes back under the same client id gets what it missed. The broker refuses packets above 260,000 bytes: it closes the connection without an acknowledgement.

EnOcean telegrams have no timestamp and no sequence number. The gateway's `receivedAt` becomes `ts`, `seq`
is null, and the device id is `eo-` plus the sender id in lower-case hex, for example `eo-0181a3f2`.

`ingest` also refuses a device timestamp more than 5 minutes in the future or more than 7 days in the past
(`timestamp_out_of_range`), and a `deviceId` or `gatewayId` that differs from the topic (`device_mismatch`).

## Kafka

| Topic                    | Partitions | Key      | Value          | Retention |
| ------------------------ | ---------- | -------- | -------------- | --------- |
| `telemetry.readings.v1`  | 6          | deviceId | `ReadingEvent` | 7 days    |
| `telemetry.anomalies.v1` | 3          | deviceId | `AnomalyEvent` | 30 days   |
| `telemetry.dlq.v1`       | 1          | none     | `DeadLetter`   | 30 days   |

Consumer groups: `writer` (readings and anomalies), `anomaly-detector` (readings), and one group per api
instance for the live stream, which starts at the end and commits nothing.

## Database

- `readings(time, device_id, metric, value, received_at, ingested_at)`: hypertable, primary key
  `(device_id, metric, time)`, compressed after 7 days, dropped after 90.
- `readings_1m`, `readings_1h`: continuous aggregates `(bucket, device_id, metric, avg, min, max, count)`
  with real-time aggregation. Their refresh windows reach back far enough to pick up late data.
- `devices(device_id, site_id, type, source, first_seen, last_seen)`.
- `latest_readings(device_id, metric, time, value)`: newest value per device and metric.
- `anomalies(id, site_id, device_id, metric, kind, severity, time, value, expected, score, message, detected_at)`.
- Late data shows up in the aggregates after the next refresh, which reaches 8 days back: every minute for
  `readings_1m`, every 5 minutes for `readings_1h`.
- `writer_stats(time, stored, duplicates, e2e_p95_ms)`: one row per batch, in the same transaction as the
  batch, so the counters are exact even after a crash.
- `writer_totals(id, stored, duplicates)`: one row with the running totals.

## Services

| Service     | Command                                      | HTTP port | What it does                                          |
| ----------- | -------------------------------------------- | --------- | ----------------------------------------------------- |
| `api`       | `node apps/pipeline/dist/main.js api`        | 4000      | REST, SSE, OpenAPI at `/docs`                         |
| `ingest`    | `node apps/pipeline/dist/main.js ingest`     | 4001      | MQTT to Kafka                                         |
| `writer`    | `node apps/pipeline/dist/main.js writer`     | 4002      | Kafka to TimescaleDB                                  |
| `migrate`   | `node apps/pipeline/dist/main.js migrate`    | -         | Creates topics and tables, then exits. Safe to repeat |
| `replay`    | `node apps/pipeline/dist/main.js replay-dlq` | -         | Sends dead letters through validation again           |
| `anomaly`   | `python -m anomaly`                          | 4003      | Readings to anomalies                                 |
| `simulator` | `node apps/simulator/dist/main.js run`       | 4004      | A fleet of devices, with faults on purpose            |
| `dashboard` | static files (nginx)                         | 8080      | React; proxies `/api` to `api`                        |

Every service serves `/health/live`, `/health/ready` and `/metrics` on its port. `api` stays ready without
Kafka and reports `degraded`, because only the live stream and `/api/pipeline` need it. Every service shuts down cleanly on
SIGTERM: stop taking work, finish what is in flight, commit, disconnect. On Kubernetes, `migrate` runs as an
init container of `api` and `writer`; a database lock lets only one of them do the work.

## API

| Path                                                          | Returns                        |
| ------------------------------------------------------------- | ------------------------------ |
| `GET /api/devices?siteId=&type=`                              | `DeviceDto[]`                  |
| `GET /api/devices/:id`                                        | `DeviceDto`                    |
| `GET /api/devices/:id/readings?metric=&from=&to=&resolution=` | `SeriesDto`                    |
| `GET /api/fleet/power?from=&to=&siteId=`                      | `FleetPowerDto`                |
| `GET /api/anomalies?deviceId=&kind=&limit=`                   | `AnomalyEvent[]`, newest first |
| `GET /api/pipeline`                                           | `PipelineStatusDto`            |
| `GET /api/stream`                                             | SSE, see `StreamEvents`        |

`resolution` is `auto` (default), `raw`, `1m` or `1h`. `auto` picks raw up to 30 minutes, minutes up to 24
hours, and hours beyond. `from` and `to` default to the last hour. A range may span up to 6 hours in raw,
7 days in minutes and 366 days in hours; beyond that the answer is 400. Errors are
`application/problem+json`, and 503 when the database or Kafka cannot be reached.

End-to-end latency is the time from the device's timestamp to the database commit. Readings that already
arrived more than 60 seconds late are left out, because they measure the device's connection and not the
pipeline. A backlog inside the pipeline does count.

A device is `online` when it was seen within the last 2 minutes, or 60 minutes for EnOcean sensors, which run
on batteries or light and send rarely.

## Replaying dead letters

`replay-dlq` reads the dead-letter topic from where the last run stopped, validates each message again and
sends the ones that now pass to `telemetry.readings.v1`. What is still invalid is reported and not written
again. `--dry-run` only reports, `--reason=<reason>` picks one reason, and `--from-beginning` starts over;
the first two do not move the saved position. When a replayed reading is older than the 8 days that the
refresh policies cover, the command waits until it is stored and then refreshes the affected hours of both
aggregates.

## Settings

| Variable                         | Default                                                   | Used by                      |
| -------------------------------- | --------------------------------------------------------- | ---------------------------- |
| `MQTT_URL`                       | `mqtt://localhost:1883`                                   | ingest, simulator            |
| `MQTT_USERNAME`, `MQTT_PASSWORD` | unset                                                     | ingest, simulator            |
| `MQTT_CLIENT_ID`                 | `ingest-0` (must be stable per instance)                  | ingest                       |
| `MQTT_CONNECTIONS`               | `64`                                                      | ingest                       |
| `KAFKA_BROKERS`                  | `localhost:9092`                                          | ingest, writer, api, anomaly |
| `DATABASE_URL`                   | `postgres://telemetry:telemetry@localhost:5432/telemetry` | writer, api, migrate, replay |
| `HTTP_PORT`                      | per service, see above                                    | all                          |
| `LOG_LEVEL`                      | `info`                                                    | all                          |
| `CORS_ORIGIN`                    | unset (same origin)                                       | api                          |
| `WRITER_BATCH_SIZE`              | `1000`                                                    | writer                       |
| `KAFKA_TOPIC_PREFIX`             | empty (tests use it to keep runs apart)                   | everything that uses Kafka   |
| `KAFKA_REPLICATION_FACTOR`       | `1`                                                       | migrate                      |
| `SIMULATOR_*`                    | see [Simulator](#simulator)                               | simulator                    |

## Simulator

`run` publishes a fleet until it is stopped. Every flag also exists as an environment variable, for example
`SIMULATOR_INTERVAL_MS`; flags win.

| Flag                   | Default   | Meaning                                                   |
| ---------------------- | --------- | --------------------------------------------------------- |
| `--interval-ms`        | `5000`    | Time between two readings of a device                     |
| `--rate`               | `1`       | Multiplier for the number of readings                     |
| `--sites`, `--devices` | `5`, `11` | Sites, and devices per site                               |
| `--duplicates`         | `0.02`    | Share of messages that are sent twice                     |
| `--late`               | `0.01`    | Share of messages that are held back and sent late        |
| `--malformed`          | `0.005`   | Broken messages added on top, as a share                  |
| `--anomalies`          | `12`      | Injected faults per hour over the whole fleet, 0 for none |
| `--seed`               | `1`       | The same seed gives the same fleet and the same faults    |
| `--duration`           | `0`       | Seconds to run, 0 for endless                             |

`burst --messages N --manifest file.json` sends an exactly known set of messages and writes down what has to
arrive. The end-to-end tests are built on it.

## Prometheus metrics

| Metric                                | Type      | Labels                                              | Service   |
| ------------------------------------- | --------- | --------------------------------------------------- | --------- |
| `ingest_messages_total`               | counter   | `channel`, `result` (`accepted`, `rejected`)        | ingest    |
| `ingest_dead_letters_total`           | counter   | `reason`                                            | ingest    |
| `ingest_publish_duration_seconds`     | histogram | -                                                   | ingest    |
| `ingest_mqtt_connected`               | gauge     | -                                                   | ingest    |
| `writer_readings_stored_total`        | counter   | -                                                   | writer    |
| `writer_readings_duplicate_total`     | counter   | -                                                   | writer    |
| `writer_batch_duration_seconds`       | histogram | -                                                   | writer    |
| `writer_batch_size`                   | histogram | -                                                   | writer    |
| `writer_end_to_end_latency_seconds`   | histogram | -                                                   | writer    |
| `writer_consumer_lag`                 | gauge     | `topic`, `partition`                                | writer    |
| `writer_retries_total`                | counter   | -                                                   | writer    |
| `anomaly_readings_processed_total`    | counter   | -                                                   | anomaly   |
| `anomaly_detected_total`              | counter   | `kind`                                              | anomaly   |
| `anomaly_processing_duration_seconds` | histogram | -                                                   | anomaly   |
| `anomaly_invalid_records_total`       | counter   | -                                                   | anomaly   |
| `anomaly_tracked_devices`             | gauge     | -                                                   | anomaly   |
| `api_http_request_duration_seconds`   | histogram | `method`, `route`, `status`                         | api       |
| `api_stream_clients`                  | gauge     | -                                                   | api       |
| `simulator_messages_published_total`  | counter   | `kind` (`normal`, `duplicate`, `late`, `malformed`) | simulator |

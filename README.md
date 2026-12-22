# Energy telemetry pipeline

Readings from smart meters, solar inverters, heat pumps, EV chargers and EnOcean sensors, from the device to a
live dashboard: MQTT, Kafka, TimescaleDB.

[![CI](https://github.com/imehdi79/energy-telemetry-pipeline/actions/workflows/ci.yml/badge.svg)](https://github.com/imehdi79/energy-telemetry-pipeline/actions/workflows/ci.yml)

**[Open the demo](https://mehdify.com/energy-telemetry-pipeline/)**. It runs the dashboard with the
project's device models in your browser, without a backend. The full pipeline starts with one command, see
below.

![Overview: power at all sites, with solar, grid, heat pumps and EV charging](docs/media/overview.png)

The hard part of telemetry is not the happy path. Devices send twice, send late, send nonsense, and services
crash in the middle of a batch. This project is about storing every valid reading exactly once anyway, and
about proving it: CI kills the services while messages are flowing and then compares every row.

```mermaid
flowchart LR
  D[Devices] -->|JSON, QoS 1| M[(MQTT)]
  G[EnOcean gateway] -->|radio telegrams| M
  M --> I[ingest<br/>validate, decode]
  I --> K[(Kafka)]
  I -->|refused, with a reason| Q[(dead letters)]
  K --> W[writer] --> T[(TimescaleDB)]
  K --> P[anomaly detector<br/>Python] --> K
  T --> A[api]
  K --> A
  A -->|REST, live stream| U[dashboard]
```

## Try it

```bash
docker compose up -d --build --wait
```

| What       | Where                      |
| ---------- | -------------------------- |
| Dashboard  | http://localhost:8080      |
| API docs   | http://localhost:4000/docs |
| Grafana    | http://localhost:3000      |
| Prometheus | http://localhost:9090      |

A simulator publishes 55 devices at five sites. On purpose, 2% of its messages are sent twice, 1% arrive late
and 0.5% are broken, and about twelve times an hour a device develops a fault for the detector to find.

## What it does

- **Keeps every reading, once.** `ingest` acknowledges an MQTT message only after Kafka has confirmed it, and
  `writer` commits its Kafka offsets only after the database has committed. Repeats are harmless, because the
  primary key is device, metric and the device's own time.
- **Refuses bad input with a reason.** Broken JSON, impossible values, wrong checksums or clocks that are days
  off go to a dead-letter topic with the original bytes. After a fix, `replay-dlq` sends them through again.
- **Speaks EnOcean.** Telegrams arrive as raw ESP3 packets. The codec checks both CRCs and decodes four
  equipment profiles: temperature (A5-02-05), temperature and humidity (A5-04-01), electricity sub-meter
  (A5-12-01) and door contact (D5-00-01).
- **Finds faults.** A Python service watches for jumps, frozen sensors, heat pumps with a poor coefficient of
  performance, and grid frequency outside its band.
- **Shows its own health.** Lag, latency, duplicates and dead letters are on the dashboard, in Grafana, and in
  alert rules that have their own tests.
- **Deploys to Kubernetes.** A Helm chart and Terraform modules, installed on a real k3s cluster in every CI
  run.

## What CI proves

Every push runs against real Kafka, Mosquitto and TimescaleDB:

| Step       | What it checks                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| `verify`   | Sends 20,000 known messages with duplicates and broken ones, then compares every row and every dead letter |
| `chaos`    | Kills `writer`, `ingest` and Kafka with SIGKILL while messages flow, then compares again                   |
| `bench`    | Measures throughput and latency                                                                            |
| Kubernetes | Applies the Terraform module to a k3s cluster, runs `helm test`, upgrades, checks that data still flows    |
| Dashboard  | Playwright against the demo and against the running stack, with accessibility checks                       |

Results of [one of these runs](https://github.com/imehdi79/energy-telemetry-pipeline/actions/runs/51103833213)
(22 December 2026). Each service was killed four times while 300 messages per second arrived:

| Killed   | Values compared | Lost | Stored twice | Arrived again and skipped | First new row after a restart |
| -------- | --------------: | ---: | -----------: | ------------------------: | ----------------------------: |
| `writer` |          39,279 |    0 |            0 |                        61 |                         4–5 s |
| `ingest` |          39,279 |    0 |            0 |                       189 |                           1 s |
| Kafka    |          98,183 |    0 |            0 |                    26,513 |                       24–25 s |

Kafka takes longest because the broker has to start and the consumer group has to form again. Why so much is
read twice then is explained in [decision 10](docs/decisions.md).

| Benchmark                                                   |                             Result |
| ----------------------------------------------------------- | ---------------------------------: |
| Throughput, MQTT publish to stored row, median of 3 runs    |   2,692 messages/s, 5,874 values/s |
| Latency at 200 messages/s, device timestamp to readable row | 159 ms p50, 252 ms p95, 273 ms p99 |

That is one GitHub-hosted runner with 4 cores and 16 GB, with the load generator, both brokers, the database
and all services on it, and one instance of each. It is a regression check, not a sizing guide.

## How it is built

| Part                 | What                                                       | Stack                                 |
| -------------------- | ---------------------------------------------------------- | ------------------------------------- |
| `apps/pipeline`      | `ingest`, `writer`, `api`, migrations, dead-letter replay  | TypeScript, NestJS, Kafka, PostgreSQL |
| `services/anomaly`   | Streaming detectors                                        | Python, aiokafka, pydantic            |
| `apps/dashboard`     | Live dashboard and the browser demo                        | React, Vite, Zustand, TanStack Query  |
| `apps/simulator`     | The device fleet, and exactly known bursts for the tests   | TypeScript, MQTT.js                   |
| `packages/contracts` | Every message, metric and API type                         | zod                                   |
| `packages/devices`   | EnOcean codec and device models, for Node and the browser  | TypeScript, no dependencies on either |
| `deploy`             | Helm chart, Terraform, Prometheus rules, Grafana dashboard | Helm, Terraform, k3s                  |

The reference for topics, tables, endpoints and settings is [docs/architecture.md](docs/architecture.md). Why
things are the way they are, and what that costs, is in [docs/decisions.md](docs/decisions.md). Deployment is
described in [deploy/README.md](deploy/README.md).

| Device                           | The pipeline's own health            |
| -------------------------------- | ------------------------------------ |
| ![Device](docs/media/device.png) | ![Pipeline](docs/media/pipeline.png) |

## Development

```bash
pnpm install                                        # Node 22 or newer, pnpm 10
docker compose up -d --wait mosquitto kafka timescaledb

export TEST_DATABASE_URL=postgres://telemetry:telemetry@localhost:5432/telemetry
export TEST_KAFKA_BROKERS=localhost:9094 TEST_MQTT_URL=mqtt://localhost:1883
pnpm check                                          # build, typecheck, lint, format, all tests

cd services/anomaly && pip install -e ".[dev]" && pytest   # Python 3.12 or newer
```

Without the three `TEST_` variables the integration tests are skipped. With the whole stack running,
`pnpm --filter @etp/e2e verify`, `chaos` and `bench` do what CI does (once, before the first run:
`pnpm --filter '@etp/e2e^...' run build`). Instructions for coding agents are in [AGENTS.md](AGENTS.md).

## Limits

- All devices are simulated. The detector's thresholds were tuned on the same device models, so they say
  nothing yet about real hardware.
- The API has no login of its own. The Helm chart puts basic authentication in front of the ingress by default;
  that is one shared door, not user management. If you publish it any other way, add a login there. MQTT has a
  password on Kubernetes and none in the local Compose setup.
- "Nothing is lost" starts at Kafka. Before that, the MQTT broker holds a message until `ingest` has passed it
  on, and it writes its queue to disk about every 6 seconds. If the broker itself is killed, messages it
  acknowledged after the last write and had not passed on yet are lost. Its queue holds 300,000 messages or
  80 MB; when it is full, new messages are dropped although the device gets an acknowledgement.
- Kafka, Mosquitto and TimescaleDB run as single nodes, so a lost disk is lost data. There are scripts for
  backup and restore in `deploy/scripts`.
- The detector keeps its state in memory and warms up again after a restart.
- CI installs the chart on a throwaway cluster. The production Terraform environment is validated and planned,
  not applied.

## Author

Built and maintained by [Mehdi Rezaei](https://github.com/imehdi79).

## License

[MIT](LICENSE)

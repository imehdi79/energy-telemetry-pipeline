# AGENTS.md

Instructions for AI coding agents working on this repository. Claude Code reads them through
`CLAUDE.md`; other agents read this file directly. Humans: start with `README.md`.

## What this is

A telemetry pipeline for energy and IoT devices. Devices publish to MQTT, `ingest` validates and forwards
to Kafka, `writer` stores in TimescaleDB, a Python service looks for anomalies, `api` serves REST and a
live stream, and a React dashboard shows it. `docs/architecture.md` is the reference for topics, tables,
endpoints, ports, settings and metric names. Read it before changing behaviour.

## Map

- `packages/contracts/`: zod schemas for every message, the metric catalogue, topic names, API types.
- `packages/devices/`: the EnOcean codec and the device models. Runs in Node and in the browser.
- `apps/pipeline/`: NestJS. One image, one entry point: `main.js ingest | writer | api | migrate | replay-dlq`.
- `apps/simulator/`: publishes a fleet of simulated devices, with faults on purpose.
- `apps/dashboard/`: React and Vite. `VITE_DEMO=1` builds the version that runs without a backend.
- `services/anomaly/`: Python, aiokafka. Streaming detectors.
- `tests/e2e/`: `verify`, `chaos` and `bench` against a running stack.
- `deploy/`: observability, Helm chart, Terraform. `docker/`: Dockerfiles.
- `docs/decisions.md`: why things are the way they are.

## Commands

| Command                                                    | What it does                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `pnpm install`                                             | Install (pnpm 10, Node 22 or newer)                                |
| `pnpm check`                                               | Build, typecheck, lint, format check, tests. Run before you finish |
| `docker compose up -d --build --wait`                      | The whole stack with simulated devices                             |
| `pnpm --filter @etp/e2e verify`                            | Sends a known set of messages and checks every row                 |
| `pnpm --filter @etp/e2e chaos`                             | Kills services in mid-stream and checks that nothing is lost       |
| `pnpm --filter @etp/e2e bench`                             | Measures throughput and latency                                    |
| `cd services/anomaly && pip install -e ".[dev]" && pytest` | The Python tests                                                   |

Integration tests run when `TEST_DATABASE_URL`, `TEST_KAFKA_BROKERS` and `TEST_MQTT_URL` are set.

## Rules

- **Acknowledge last.** MQTT is acknowledged after Kafka confirmed, Kafka offsets are committed after the
  database committed. Never swap the order, and never acknowledge inside a `catch`.
- **Time comes from the device.** Keys, windows and detectors use the reading's `ts`. A server clock in a
  key would turn a retry into a second row.
- **Contracts first.** A new metric or field starts in `packages/contracts`. A breaking change gets a new
  topic version. The Python models mirror the zod schemas and a test compares the output.
- **Nothing is dropped silently.** What cannot be processed goes to the dead-letter topic with a reason
  from `DLQ_REASONS`. The one exception is the detector: `writer` already dead-letters a bad record from
  the readings topic, so `anomaly` only counts and logs it.
- **Migrations are append-only.** Add a new one; never edit one that has been applied.
- **`packages/*` stay pure.** No Node APIs and no I/O, because the browser demo uses them. ESLint checks it.
- **Metric names are an interface.** Alerts, Grafana and `docs/architecture.md` use them. Change all four
  together.
- **No made-up numbers.** Performance figures in the README come from `bench` in CI and link to the run.

# Decisions

Short notes on the choices that shape the system, and what they cost.

## 1. At least once everywhere, idempotent at the end

Exactly-once between MQTT, Kafka and a database would need a transaction across three systems. Instead each
hop may repeat a message, and the last write ignores repeats: `(device_id, metric, time)` is the primary key
and `time` is the device's own clock. This is simple to reason about and simple to test: kill anything at any
point, then count rows.

Cost: a device that sends two different values for the same metric and millisecond loses the second one. A
device that corrects a value would need a different design.

## 2. Kafka between MQTT and the database

An MQTT broker is good at many unreliable connections and poor at being a buffer. Kafka keeps seven days of
readings, so the database can be down, a second consumer (the detector) can read the same data at its own
pace, and a bug in the writer can be fixed and replayed by resetting offsets.

Cost: one more system to run. For a few dozen devices, MQTT straight into Postgres would be enough. This
repository is about the case where it is not.

## 3. Several MQTT connections in one process

MQTT.js processes the messages of one connection strictly one after another and only acknowledges when the
handler is finished. Waiting for Kafka would limit a connection to one message per round trip. Opening
several connections in one shared-subscription group gives parallelism without giving up the late
acknowledgement, and Kafka's producer batches across them.

Cost: order between two messages of one device is no longer guaranteed in `ingest`. Nothing downstream
depends on it for correctness: rows are keyed by device time, and `latest_readings` only moves forward. The
detectors skip readings older than the last one they saw, so while `ingest` works off a backlog an anomaly can
go unreported. The readings themselves are always stored.

## 4. A narrow table

One row per value, `(time, device_id, metric, value)`, instead of one column per metric. New device types
need no migration, one continuous aggregate covers all metrics, and compression by device and metric works
well on long runs of similar values.

Cost: more rows, and reading several metrics of a device at once needs a pivot.

## 5. One NestJS image with several commands

`ingest`, `writer` and `api` share contracts, configuration, logging, health checks and the Kafka client, so
they are one codebase and one image, started with different commands. They still scale and fail separately.

Cost: a change in one rolls out all three.

## 6. The detector is Python and separate

It is a consumer group of its own, so it can lag, crash or be replaced without touching storage. Python is
where the libraries are if the simple statistics in here are ever replaced by a trained model.

Cost: the message contract exists twice. A test on each side checks real messages of the other.

## 7. Dead letters keep the original bytes

A refused message is stored as it arrived, with the reason. After a fix, `replay-dlq` sends it through the
same validation again. Logs would tell us that something was wrong, but not let us repair it.

## 8. The public demo has no backend

The hosted dashboard runs the simulator's device models in the browser. It costs nothing, cannot be
overloaded and is always up, and it says plainly what it is. The real pipeline runs with one command locally
and is tested in CI on Docker Compose and on Kubernetes.

## 9. No admin client in long-running services

Lag and readiness need offsets and metadata. Asking through the Kafka admin client looked natural, until the
chaos test killed a real broker: librdkafka 2.16 aborts the whole process when an admin request for group
offsets is cut off at the wrong moment. The services now ask through a consumer that never subscribes, which
uses other code. Only `migrate` still has an admin client.

Cost: a few more lines, and a reason to run the chaos test against the real broker and not a stand-in.

## 10. After a broker restart, part of the topic is read again

`writer` keeps storing what it has already fetched when Kafka goes away, but it cannot commit. Once Kafka is
back, reading starts at the last commit, so everything since then arrives twice and is skipped by the primary
key. Holding back the inserts until Kafka answers would avoid that, and would make the database wait for a
system it does not need.

#!/usr/bin/env bash
# Replaces the bundled database with a dump from backup.sh, then lets the writer read again what Kafka has
# kept since the dump, so that nothing between the dump and now is missing.
#
#   deploy/scripts/restore.sh telemetry-2026-01-31T020000Z.dump
#
# NAMESPACE and RELEASE default to telemetry. RELEASE is the first part of the pod names. Needs GNU date.
set -euo pipefail

namespace=${NAMESPACE:-telemetry}
release=${RELEASE:-telemetry}
dump=${1:?usage: restore.sh <dump>}

if ! [[ $(basename "$dump") =~ ([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})Z\.dump$ ]]; then
  echo "The name has to end in the start time of the dump, such as 2026-01-31T020000Z.dump" >&2
  exit 2
fi
# One hour earlier than the dump, because the writer can have been behind at that time. Reading too much does
# no harm: rows that exist already are skipped.
started="${BASH_REMATCH[1]} ${BASH_REMATCH[2]}:${BASH_REMATCH[3]}:${BASH_REMATCH[4]} UTC"
from=$(date -u -d "$started - 1 hour" +%Y-%m-%dT%H:%M:%S.000)

k() { kubectl -n "$namespace" "$@"; }
db() { k exec -i "$release-timescaledb-0" -- "$@"; }
sql() { db psql -U telemetry -d "$1" -v ON_ERROR_STOP=1 -q -o /dev/null -c "$2"; }
replicas() { k get deployment "$release-$1" -o 'jsonpath={.spec.replicas}'; }

test -s "$dump"
writers=$(replicas writer)
apis=$(replicas api)
if [ "$writers" = 0 ] || [ "$apis" = 0 ]; then
  echo "The writer or the api has 0 replicas, perhaps from a restore that did not finish. Scale them up first." >&2
  exit 1
fi

echo "Stopping the writer and the api"
k scale deployment "$release-writer" "$release-api" --replicas=0
for ((i = 0; ; i++)); do
  left=$(k get pods -l "app.kubernetes.io/instance=$release,app.kubernetes.io/component in (writer,api)" -o name)
  if [ -z "$left" ]; then break; fi
  if [ "$i" = 60 ]; then
    echo "Still running after two minutes: $left" >&2
    exit 1
  fi
  sleep 2
done

echo "Loading $dump"
db dropdb -U telemetry --maintenance-db=postgres --force --if-exists telemetry
db createdb -U telemetry --maintenance-db=postgres telemetry
sql telemetry 'CREATE EXTENSION IF NOT EXISTS timescaledb'
sql telemetry 'SELECT timescaledb_pre_restore()'
db pg_restore -U telemetry -d telemetry --no-owner --exit-on-error < "$dump"
sql telemetry 'SELECT timescaledb_post_restore()'
sql telemetry 'ANALYZE'

echo "Setting the writer back to $from UTC"
# The small heap leaves the memory of the container to the broker. The tool only resets a group without
# members, which is why the writer had to stop.
k exec "$release-kafka-0" -- env KAFKA_HEAP_OPTS=-Xmx64m /opt/kafka/bin/kafka-consumer-groups.sh \
  --bootstrap-server localhost:9092 --group writer \
  --topic telemetry.readings.v1 --topic telemetry.anomalies.v1 \
  --reset-offsets --to-datetime "$from" --execute

echo "Starting the writer and the api"
k scale deployment "$release-writer" --replicas="$writers"
k scale deployment "$release-api" --replicas="$apis"
k rollout status deployment "$release-writer" --timeout=5m
k rollout status deployment "$release-api" --timeout=5m
echo "Done. The writer is catching up: see writer_consumer_lag, or writerLag in /api/pipeline"

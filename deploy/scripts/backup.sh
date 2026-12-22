#!/usr/bin/env bash
# Writes a dump of the bundled database to <directory>/telemetry-<start time in UTC>.dump
#
#   deploy/scripts/backup.sh [directory]
#
# NAMESPACE and RELEASE default to telemetry. RELEASE is the first part of the pod names.
set -euo pipefail

namespace=${NAMESPACE:-telemetry}
release=${RELEASE:-telemetry}

# restore.sh reads the time from the name, so it is taken before the dump starts.
file=${1:-.}/telemetry-$(date -u +%Y-%m-%dT%H%M%SZ).dump

# pg_dump warns about circular foreign keys in the catalog of TimescaleDB. That is expected.
kubectl -n "$namespace" exec "$release-timescaledb-0" -- pg_dump -U telemetry -Fc telemetry > "$file.partial"
mv "$file.partial" "$file"
echo "$file"

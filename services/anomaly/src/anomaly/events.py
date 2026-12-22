"""Turns a detector finding into the event on `telemetry.anomalies.v1`."""

from datetime import datetime
from uuid import UUID, uuid5

from anomaly.contracts import AnomalyEvent, AnomalyKind, ReadingEvent, utc_timestamp
from anomaly.detectors import Finding

# Must never change: the writer recognises repeated events by the ids derived from it.
ANOMALY_NAMESPACE = UUID("6f0b1c5e-3f5c-5d0a-9a53-0d3c1b0f7e21")


def anomaly_id(device_id: str, metric: str, kind: AnomalyKind, ts: str) -> str:
    return str(uuid5(ANOMALY_NAMESPACE, f"{device_id}|{metric}|{kind}|{ts}"))


def to_event(
    reading: ReadingEvent, metric: str, kind: AnomalyKind, finding: Finding, detected_at: datetime
) -> AnomalyEvent:
    return AnomalyEvent(
        id=anomaly_id(reading.deviceId, metric, kind, reading.ts),
        siteId=reading.siteId,
        deviceId=reading.deviceId,
        metric=metric,
        kind=kind,
        severity=finding.severity,
        ts=reading.ts,
        value=finding.value,
        expected=None if finding.expected is None else round(finding.expected, 3),
        score=round(finding.score, 2),
        message=finding.message,
        detectedAt=utc_timestamp(detected_at),
    )

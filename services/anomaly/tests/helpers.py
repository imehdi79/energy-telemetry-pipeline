import json
from collections.abc import Iterable, Mapping, Sequence
from datetime import UTC, datetime, timedelta

from anomaly.contracts import AnomalyEvent, ReadingEvent, utc_timestamp
from anomaly.detectors import Detector, Finding
from anomaly.engine import Engine

START = datetime(2026, 4, 14, 10, tzinfo=UTC)


def ts(seconds: float) -> str:
    return utc_timestamp(START + timedelta(seconds=seconds))


def reading(
    seconds: float, metrics: Mapping[str, float], *, device: str = "ulm-meter-1", source: str = "json"
) -> ReadingEvent:
    return ReadingEvent.model_validate_json(payload(seconds, metrics, device=device, source=source))


def payload(
    seconds: float, metrics: Mapping[str, float], *, device: str = "ulm-meter-1", source: str = "json"
) -> bytes:
    """A complete record as `ingest` writes it, including the fields this service ignores."""
    event = {
        "v": 1,
        "id": f"{device}@{ts(seconds)}",
        "siteId": "ulm",
        "deviceId": device,
        "type": "smart_meter",
        "source": source,
        "seq": 1,
        "ts": ts(seconds),
        "receivedAt": ts(seconds),
        "metrics": metrics,
    }
    return json.dumps(event).encode()


def observe_all(
    detector: Detector, samples: Iterable[float | Sequence[float]], interval_s: float = 10
) -> list[tuple[int, Finding]]:
    """Feeds evenly spaced samples; returns the findings with the index of the sample that caused them."""
    findings = []
    for index, sample in enumerate(samples):
        values = sample if isinstance(sample, Sequence) else [sample]
        finding = detector.observe(1_000_000 + index * interval_s, values)
        if finding is not None:
            findings.append((index, finding))
    return findings


def process_all(engine: Engine, readings: Iterable[ReadingEvent]) -> list[AnomalyEvent]:
    return [event for item in readings for event in engine.process(item)]

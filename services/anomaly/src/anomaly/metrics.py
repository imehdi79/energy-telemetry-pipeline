"""Prometheus metrics. Names and labels are listed in docs/architecture.md."""

from typing import get_args

from prometheus_client import CollectorRegistry, Counter, Gauge, Histogram, disable_created_metrics

from anomaly.contracts import AnomalyKind

disable_created_metrics()  # type: ignore[no-untyped-call]


class Metrics:
    def __init__(self, registry: CollectorRegistry | None = None) -> None:
        self.registry = registry or CollectorRegistry()
        self.readings_processed = Counter(
            "anomaly_readings_processed_total", "Readings run through the detectors.", registry=self.registry
        )
        self.invalid_records = Counter(
            "anomaly_invalid_records_total", "Records skipped as unreadable.", registry=self.registry
        )
        self.detected = Counter(
            "anomaly_detected_total", "Anomalies published.", ["kind"], registry=self.registry
        )
        self.processing_duration = Histogram(
            "anomaly_processing_duration_seconds",
            "Time to process one batch, from reading it to committing it.",
            registry=self.registry,
        )
        self.tracked_devices = Gauge(
            "anomaly_tracked_devices", "Devices with detector state in memory.", registry=self.registry
        )
        for kind in get_args(AnomalyKind):
            self.detected.labels(kind=kind)

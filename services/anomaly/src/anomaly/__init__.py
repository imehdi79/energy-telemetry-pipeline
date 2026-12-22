"""Streaming anomaly detection on `telemetry.readings.v1`.

The service reads device readings, keeps a small amount of state per device and metric, and writes
`telemetry.anomalies.v1`. Offsets are committed only after the anomalies of a batch are confirmed, so
delivery is at least once. The event id is derived from device, metric, kind and timestamp, which makes a
repeated event harmless to the writer.

Known limit: the state lives in memory. After a restart, or when a partition moves to another instance,
the detectors warm up again. Until then a spike goes unnoticed, and an anomaly that was already in
progress is reported a second time with a later timestamp. Persisting the state would cost more than this
is worth here, because the longest warm-up is a matter of minutes for devices that report every few seconds.
"""

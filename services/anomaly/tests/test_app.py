import json
import logging
import urllib.error
import urllib.request

import pytest
from pydantic import ValidationError

from anomaly.health import Health
from anomaly.http import http_server
from anomaly.logs import JsonFormatter
from anomaly.metrics import Metrics
from anomaly.settings import Settings


def test_defaults_and_environment() -> None:
    settings = Settings.from_env({"KAFKA_BROKERS": "", "HTTP_PORT": "5000", "LOG_LEVEL": "warn"})
    assert settings.kafka_brokers == "localhost:9092"
    assert (settings.http_port, settings.log_level) == (5000, "WARNING")
    assert settings.readings_topic == "telemetry.readings.v1"


def test_the_prefix_applies_to_both_topics() -> None:
    settings = Settings.from_env({"KAFKA_TOPIC_PREFIX": "t1."})
    assert settings.readings_topic == "t1.telemetry.readings.v1"
    assert settings.anomalies_topic == "t1.telemetry.anomalies.v1"


@pytest.mark.parametrize("env", [{"HTTP_PORT": "x"}, {"LOG_LEVEL": "loud"}, {"KAFKA_TOPIC_PREFIX": "a b"}])
def test_wrong_settings_are_refused(env: dict[str, str]) -> None:
    with pytest.raises(ValidationError):
        Settings.from_env(env)


def test_log_lines_are_json_with_extras_and_errors() -> None:
    try:
        raise RuntimeError("boom")
    except RuntimeError as error:
        record = logging.makeLogRecord(
            {"name": "x", "levelname": "ERROR", "msg": "a %s", "args": ("b",), "partition": 3}
        )
        record.exc_info = (type(error), error, error.__traceback__)
    entry = json.loads(JsonFormatter().format(record))
    assert (entry["level"], entry["msg"], entry["partition"]) == ("error", "a b", 3)
    assert "boom" in entry["error"]


def get(url: str) -> tuple[int, str]:
    try:
        with urllib.request.urlopen(url, timeout=5) as response:
            return response.status, response.read().decode()
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()


def test_http_endpoints_tell_the_truth() -> None:
    now = 0.0
    health, metrics = Health(clock=lambda: now), Metrics()
    with http_server(0, health, metrics.registry) as port:
        base = f"http://127.0.0.1:{port}"
        assert get(f"{base}/health/live")[0] == 200
        assert get(f"{base}/health/ready")[0] == 503
        health.ready = True
        assert get(f"{base}/health/ready")[0] == 200
        now = 31.0  # no beat: the event loop is stuck
        assert get(f"{base}/health/live")[0] == 503
        assert get(f"{base}/health/ready")[0] == 503
        status, body = get(f"{base}/metrics")
        assert get(f"{base}/nope")[0] == 404
    assert status == 200
    for name in (
        "anomaly_readings_processed_total 0.0",
        'anomaly_detected_total{kind="spike"} 0.0',
        "anomaly_processing_duration_seconds_count 0.0",
    ):
        assert name in body

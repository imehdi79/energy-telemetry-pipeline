"""The output has to satisfy the zod schemas in packages/contracts, which are the source of truth."""

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import get_args
from uuid import UUID

import pytest
from pydantic import ValidationError

from anomaly.contracts import (
    ANOMALIES_TOPIC,
    READINGS_TOPIC,
    UTC_TIMESTAMP_PATTERN,
    AnomalyEvent,
    AnomalyKind,
    ReadingEvent,
)
from anomaly.detectors import RULES
from anomaly.engine import Engine

from .helpers import payload, process_all, reading

CONTRACTS = Path(__file__).parents[3] / "packages" / "contracts"


@pytest.fixture(scope="module")
def events() -> list[AnomalyEvent]:
    """One event of each kind."""
    meter = [reading(10 * i, {"voltage_v": 230.0, "frequency_hz": 50 + i / 1000}) for i in range(40)]
    faults = [reading(400, {"voltage_v": 300.0, "frequency_hz": 49.5})]
    pump = [
        reading(10 * i, {"thermal_power_w": 0, "electrical_power_w": 2000}, device="hp") for i in range(40)
    ]
    found = process_all(Engine(), [*meter, *faults, *pump])
    assert {event.kind for event in found} == set(get_args(AnomalyKind))
    return found


def test_event_json_has_the_agreed_shape(events: list[AnomalyEvent]) -> None:
    for event in events:
        data = json.loads(event.model_dump_json())
        assert data["v"] == 1
        assert UUID(data["id"]).version == 5
        assert re.fullmatch(UTC_TIMESTAMP_PATTERN, data["ts"])
        assert re.fullmatch(UTC_TIMESTAMP_PATTERN, data["detectedAt"])


@pytest.mark.skipif(not (CONTRACTS / "src").exists(), reason="outside the monorepo")
def test_names_match_the_typescript_contracts(events: list[AnomalyEvent]) -> None:
    messages = (CONTRACTS / "src/messages.ts").read_text()
    schema = messages.split("anomalyEventSchema = z.object({")[1].split("\n});")[0]
    assert re.findall(r"^  (\w+):", schema, re.MULTILINE) == list(AnomalyEvent.model_fields)
    kinds = messages.split("ANOMALY_KINDS = [")[1].split("]")[0]
    assert tuple(re.findall(r"'(\w+)'", kinds)) == get_args(AnomalyKind)
    topics = (CONTRACTS / "src/topics.ts").read_text()
    assert f"'{READINGS_TOPIC}'" in topics
    assert f"'{ANOMALIES_TOPIC}'" in topics
    metrics = set(re.findall(r"^  (\w+): \{ unit", (CONTRACTS / "src/metrics.ts").read_text(), re.MULTILINE))
    assert {name for rule in RULES for name in rule.inputs} <= metrics


@pytest.mark.skipif(
    shutil.which("node") is None or not (CONTRACTS / "dist/index.js").exists(),
    reason="needs node and the built contracts package",
)
def test_events_pass_the_zod_schema(events: list[AnomalyEvent]) -> None:
    script = f"""
      import {{ anomalyEventSchema }} from '{(CONTRACTS / "dist/index.js").as_uri()}';
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      for (const event of JSON.parse(Buffer.concat(chunks))) anomalyEventSchema.parse(event);
    """
    body = "[" + ",".join(event.model_dump_json() for event in events) + "]"
    result = subprocess.run(
        ["node", "--input-type=module", "-e", script], input=body, capture_output=True, text=True, timeout=30
    )
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize(
    "change",
    [
        {"v": 2},
        {"ts": "2026-04-14T10:00:00Z"},
        {"ts": "2026-02-30T10:00:00.000Z"},
        {"deviceId": "a b"},
        {"metrics": {"voltage_v": "230"}},
        {"metrics": None},
    ],
)
def test_readings_that_break_the_contract_are_refused(change: dict[str, object]) -> None:
    broken = json.loads(payload(0, {"voltage_v": 230})) | change
    with pytest.raises(ValidationError):
        ReadingEvent.model_validate_json(json.dumps(broken))

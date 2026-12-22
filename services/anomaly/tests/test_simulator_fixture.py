"""Four hours of one simulated site. `fixtures/generate.mjs` writes the file and lists the faults in it."""

import gzip
import json
from collections import defaultdict
from pathlib import Path

from anomaly.contracts import ReadingEvent
from anomaly.engine import Engine

FIXTURE = Path(__file__).parent / "fixtures" / "simulator.jsonl.gz"


def test_every_injected_fault_is_found_and_nothing_else() -> None:
    engine = Engine()
    falsified: dict[tuple[str, str], set[str]] = defaultdict(set)
    events = []
    with gzip.open(FIXTURE, "rb") as lines:
        for line in lines:
            reading = ReadingEvent.model_validate_json(line)
            if injected := json.loads(line).get("injected"):
                falsified[reading.deviceId, injected].add(reading.ts)
            events += engine.process(reading)

    found = [(event.deviceId, event.kind) for event in events]
    assert set(found) == set(falsified)
    assert sorted(kind for _, kind in found) == ["flatline", "grid_frequency", "low_cop", "spike", "spike"]
    assert all(event.ts in falsified[event.deviceId, event.kind] for event in events)

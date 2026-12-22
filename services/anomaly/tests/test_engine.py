from anomaly.detectors.grid_frequency import rules as frequency_rules
from anomaly.engine import Engine

from .helpers import process_all, reading, ts


def test_duplicates_and_late_readings_change_nothing() -> None:
    engine = Engine(frequency_rules())
    low, normal = reading(20, {"frequency_hz": 49.5}), reading(10, {"frequency_hz": 50.0})
    assert len(engine.process(low)) == 1
    # The late normal value would otherwise end the excursion and let the repetition report it again.
    assert process_all(engine, [low, normal, low]) == []


def test_devices_do_not_share_state() -> None:
    engine = Engine(frequency_rules())
    events = process_all(engine, [reading(0, {"frequency_hz": 49.5}, device=name) for name in ("a", "b")])
    assert [event.deviceId for event in events] == ["a", "b"]


def test_an_event_takes_its_time_from_the_reading_and_its_id_is_reproducible() -> None:
    [first] = Engine().process(reading(5, {"frequency_hz": 49.5}))
    [second] = Engine().process(reading(5, {"frequency_hz": 49.5}))
    assert first.ts == ts(5)
    assert first.id == second.id
    [other] = Engine().process(reading(6, {"frequency_hz": 49.5}))
    assert other.id != first.id


def test_idle_devices_are_forgotten() -> None:
    engine = Engine(idle_after_s=60)
    process_all(engine, [reading(0, {"voltage_v": 230}, device="gone")])
    process_all(engine, [reading(10 * i, {"voltage_v": 230}, device="here") for i in range(1, 10)])
    assert engine.device_count == 1


def test_the_number_of_devices_is_bounded() -> None:
    engine = Engine(max_devices=10)
    process_all(engine, [reading(i, {"voltage_v": 230}, device=f"d{i}") for i in range(100)])
    assert engine.device_count == 10


def test_a_rule_waits_for_all_of_its_metrics() -> None:
    assert process_all(Engine(), [reading(10 * i, {"thermal_power_w": 0}) for i in range(100)]) == []

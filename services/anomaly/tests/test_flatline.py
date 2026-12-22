import random

from anomaly.detectors.flatline import LIMITS, FlatlineDetector
from anomaly.engine import Engine

from .helpers import observe_all, process_all, reading


def voltage() -> FlatlineDetector:
    return FlatlineDetector(LIMITS["voltage_v"])


def noise(count: int) -> list[float]:
    rng = random.Random(5)
    return [round(231 + rng.uniform(-0.4, 0.4), 1) for _ in range(count)]


def test_a_stuck_sensor_is_reported_once_after_the_hold_time() -> None:
    [(index, finding)] = observe_all(voltage(), [*noise(50), *[229.7] * 200])
    assert index == 50 + 24
    assert finding.value == 229.7
    assert finding.expected is None
    assert "4 minutes" in finding.message


def test_it_is_reported_again_after_the_sensor_recovered() -> None:
    samples = [*[229.7] * 40, *noise(20), *[230.1] * 40]
    assert len(observe_all(voltage(), samples)) == 2


def test_noise_is_normal() -> None:
    assert observe_all(voltage(), noise(5000)) == []


def test_a_few_equal_readings_far_apart_prove_nothing() -> None:
    assert observe_all(voltage(), [230.0] * 9, interval_s=120) == []


def test_counting_starts_again_after_a_gap() -> None:
    detector = voltage()
    assert observe_all(detector, [230.0] * 20) == []
    later = 1_000_000 + 3600
    assert all(detector.observe(later + 10 * index, [230.0]) is None for index in range(20))


def test_quantised_enocean_sensors_and_a_sleeping_inverter_may_repeat_values() -> None:
    room = [reading(10 * i, {"temperature_c": 21.0}, source="enocean", device="eo-1") for i in range(500)]
    night = [
        reading(10 * i, {"pv_power_w": 0, "energy_yield_kwh": 812.4, "module_temperature_c": 4.1})
        for i in range(500)
    ]
    assert process_all(Engine(), [*room, *night]) == []


def test_a_json_temperature_sensor_that_is_stuck_is_found() -> None:
    stuck = [reading(10 * i, {"temperature_c": 8.13}) for i in range(60)]
    assert [event.kind for event in process_all(Engine(), stuck)] == ["flatline"]

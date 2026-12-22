import math
import random

import pytest

from anomaly.detectors.spike import LIMITS, SpikeDetector

from .helpers import observe_all


def noisy(level: float, sigma: float, count: int, seed: int = 1) -> list[float]:
    rng = random.Random(seed)
    return [round(rng.gauss(level, sigma), 1) for _ in range(count)]


def voltage() -> SpikeDetector:
    return SpikeDetector(LIMITS["voltage_v"])


@pytest.mark.parametrize("jump", [70.0, -70.0])
def test_a_single_jump_is_reported_once_with_the_level_as_expectation(jump: float) -> None:
    samples = noisy(231, 0.5, 200)
    samples[100] = 231 + jump
    [(index, finding)] = observe_all(voltage(), samples)
    assert index == 100
    assert finding.severity == "critical"
    assert finding.value == 231 + jump
    assert finding.expected == pytest.approx(231, abs=2)


def test_an_event_of_several_readings_is_reported_once() -> None:
    samples = noisy(231, 0.5, 200)
    samples[100:104] = [262, 270, 265, 263]
    assert [index for index, _ in observe_all(voltage(), samples)] == [100]


def test_an_outlier_does_not_move_the_baseline() -> None:
    samples = noisy(231, 0.5, 300)
    samples[100] = 300.0
    samples[200] = 256.0
    findings = observe_all(voltage(), samples)
    assert [index for index, _ in findings] == [100, 200]
    assert findings[1][1].expected == pytest.approx(231, abs=2)


def test_a_permanent_change_becomes_the_new_baseline() -> None:
    samples = noisy(231, 0.5, 100) + noisy(260, 0.5, 200)
    samples[250] = 231.0
    assert [index for index, _ in observe_all(voltage(), samples)] == [100, 250]


def test_an_erratic_sensor_is_reported_once_per_cool_down() -> None:
    samples = noisy(231, 0.5, 100) + [150.0, 300.0] * 90  # 30 minutes
    assert 1 <= len(observe_all(voltage(), samples)) <= 6


def test_a_spike_during_warm_up_neither_reports_nor_becomes_the_baseline() -> None:
    samples = noisy(231, 0.5, 100)
    samples[8] = 400.0
    samples[60] = 280.0
    assert [index for index, _ in observe_all(voltage(), samples)] == [60]


def test_a_sensor_with_much_noise_gets_a_wider_limit() -> None:
    assert observe_all(voltage(), noisy(231, 5, 2000)) == []


def test_a_long_silence_starts_the_warm_up_again() -> None:
    detector = voltage()
    observe_all(detector, noisy(231, 0.5, 50))
    assert detector.observe(1_000_000 + 24 * 3600, [400.0]) is None


@pytest.mark.parametrize("interval_s", [5, 10, 60])
def test_voltage_steps_from_switched_loads_are_normal(interval_s: float) -> None:
    rng = random.Random(3)
    samples = [
        231 + rng.gauss(0, 0.5) - (5.0 if index // 40 % 2 else 0) - (3.0 if index // 25 % 2 else 0)
        for index in range(3000)
    ]
    assert observe_all(voltage(), samples, interval_s) == []


@pytest.mark.parametrize("interval_s", [5, 10, 60])
def test_module_temperature_under_passing_clouds_is_normal(interval_s: float) -> None:
    def temperature(second: float) -> float:
        sun = max(0.0, math.sin(math.pi * second / (12 * 3600)))
        clouds = 0.5 + 0.5 * math.sin(second / 180)
        return 15 + 30 * sun * (1 - 0.7 * clouds)

    samples = [temperature(index * interval_s) for index in range(int(12 * 3600 / interval_s))]
    assert observe_all(SpikeDetector(LIMITS["module_temperature_c"]), samples, interval_s) == []


@pytest.mark.parametrize("metric", ["flow_temperature_c", "return_temperature_c"])
def test_a_cycling_heat_pump_is_normal(metric: str) -> None:
    samples: list[float] = []
    for _ in range(12):
        samples += [35 + 7 * min(1.0, minute / 6) for minute in range(20)]
        samples += [max(33.0, 40 - 0.3 * minute) for minute in range(25)]
    assert observe_all(SpikeDetector(LIMITS[metric]), samples, 60) == []


def test_a_sparse_room_sensor_may_drift_between_telegrams() -> None:
    samples = [21, 21.2, 21.2, 21, 20.8, 21, 21.2, 21, 21, 21.2, 21, 21, 21, 17, 15.5, 18, 20, 21]
    assert observe_all(SpikeDetector(LIMITS["temperature_c"]), samples, 15 * 60) == []


def test_power_is_not_watched() -> None:
    assert not [metric for metric in LIMITS if metric.endswith("_w")]

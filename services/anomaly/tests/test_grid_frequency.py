import math

import pytest

from anomaly.detectors.grid_frequency import GridFrequencyDetector

from .helpers import observe_all


def severities(samples: list[float]) -> list[tuple[int, str]]:
    return [(index, finding.severity) for index, finding in observe_all(GridFrequencyDetector(), samples)]


@pytest.mark.parametrize("value", [49.8, 50.0, 50.2])
def test_the_normal_band_includes_its_limits(value: float) -> None:
    assert severities([value]) == []


@pytest.mark.parametrize("value", [49.79, 50.21, 49.0, 51.0])
def test_outside_the_band_is_a_warning(value: float) -> None:
    assert severities([50.0, value]) == [(1, "warning")]


@pytest.mark.parametrize("value", [48.99, 51.01])
def test_beyond_one_hertz_is_critical(value: float) -> None:
    assert severities([50.0, value]) == [(1, "critical")]


def test_an_excursion_reports_each_level_once() -> None:
    samples = [50.0, 49.7, 49.6, 49.3, 48.9, 48.8, 48.98, 49.02, 49.3, 49.7, 49.9, 50.0]
    assert severities(samples) == [(1, "warning"), (4, "critical")]


def test_hovering_at_the_limit_reports_once() -> None:
    assert severities([50.19, 50.21] * 100) == [(1, "warning")]


def test_after_returning_to_normal_the_next_excursion_counts() -> None:
    assert severities([50.3, 50.0, 49.7]) == [(0, "warning"), (2, "warning")]


def test_ordinary_control_deviations_are_normal() -> None:
    assert severities([50 + 0.08 * math.sin(index / 30) for index in range(5000)]) == []

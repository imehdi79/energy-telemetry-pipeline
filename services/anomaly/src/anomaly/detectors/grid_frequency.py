"""Grid frequency outside the normal band.

In the Continental European grid 49.8 to 50.2 Hz is the band of normal control; at 49.0 Hz load shedding
starts. Hysteresis keeps a frequency that hovers at a limit from being reported again and again.
"""

from collections.abc import Sequence
from enum import IntEnum

from anomaly.detectors.base import Finding, Rule

NOMINAL_HZ = 50.0
WARNING_HZ = 0.2
CRITICAL_HZ = 1.0
HYSTERESIS_HZ = 0.05


class Level(IntEnum):
    NORMAL = 0
    WARNING = 1
    CRITICAL = 2


def next_level(current: Level, deviation: float) -> Level:
    """Rises at a limit, falls only once the deviation is `HYSTERESIS_HZ` inside it."""
    # Rounded because 50.2 - 50.0 is slightly more than 0.2 in binary floating point.
    deviation = round(deviation, 6)
    critical = CRITICAL_HZ - (HYSTERESIS_HZ if current >= Level.CRITICAL else 0)
    warning = WARNING_HZ - (HYSTERESIS_HZ if current >= Level.WARNING else 0)
    if deviation > critical:
        return Level.CRITICAL
    return Level.WARNING if deviation > warning else Level.NORMAL


class GridFrequencyDetector:
    """Reports when the level rises; falling back is not an anomaly."""

    def __init__(self) -> None:
        self._level = Level.NORMAL

    def observe(self, at: float, values: Sequence[float]) -> Finding | None:
        value = values[0]
        deviation = abs(value - NOMINAL_HZ)
        previous, self._level = self._level, next_level(self._level, deviation)
        if self._level <= previous:
            return None
        critical = self._level is Level.CRITICAL
        limit = CRITICAL_HZ if critical else WARNING_HZ
        side = "above" if value > NOMINAL_HZ else "below"
        bound = NOMINAL_HZ + limit if value > NOMINAL_HZ else NOMINAL_HZ - limit
        return Finding(
            severity="critical" if critical else "warning",
            value=value,
            expected=NOMINAL_HZ,
            score=deviation / limit,
            message=f"Grid frequency of {value:.2f} Hz is {side} {bound:.1f} Hz",
        )


def rules() -> tuple[Rule, ...]:
    return (Rule(kind="grid_frequency", inputs=("frequency_hz",), create=GridFrequencyDetector),)

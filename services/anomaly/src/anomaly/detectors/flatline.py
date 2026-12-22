"""A sensor that repeats exactly the same value although its quantity always moves a little.

Only metrics with constant natural noise are listed. States, counters and power (0 W all night) repeat
values in normal operation, and so does a solar module at night, which follows the air temperature in steps
of 0.1 °C. EnOcean telegrams are left out altogether: with 8 bits per value a calm room stays on one step.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from functools import partial

from anomaly.detectors.base import Finding, Rule

MIN_SAMPLES = 10
MAX_GAP_S = 10 * 60
"""After a longer silence nobody knows what the value did in between, so counting starts again."""


@dataclass(frozen=True, slots=True)
class FlatlineLimits:
    label: str
    unit: str
    hold_s: float


LIMITS: dict[str, FlatlineLimits] = {
    "voltage_v": FlatlineLimits("Voltage", "V", hold_s=4 * 60),
    "frequency_hz": FlatlineLimits("Grid frequency", "Hz", hold_s=4 * 60),
    "temperature_c": FlatlineLimits("Temperature", "°C", hold_s=4 * 60),
}


class FlatlineDetector:
    """Reports once per flat stretch."""

    def __init__(self, limits: FlatlineLimits) -> None:
        self._limits = limits
        self._value: float | None = None
        self._since = 0.0
        self._last_at = 0.0
        self._samples = 0
        self._reported = False

    def observe(self, at: float, values: Sequence[float]) -> Finding | None:
        value = values[0]
        if value != self._value or at - self._last_at > MAX_GAP_S:
            self._value = value
            self._since = at
            self._samples = 0
            self._reported = False
        self._last_at = at
        self._samples += 1

        held = at - self._since
        if self._reported or held < self._limits.hold_s or self._samples < MIN_SAMPLES:
            return None
        self._reported = True
        label, unit = self._limits.label, self._limits.unit
        return Finding(
            severity="warning",
            value=value,
            expected=None,
            score=held / self._limits.hold_s,
            message=f"{label} has been exactly {value:g} {unit} for {held / 60:.0f} minutes",
        )


def rules() -> tuple[Rule, ...]:
    return tuple(
        Rule(
            kind="flatline",
            inputs=(metric,),
            create=partial(FlatlineDetector, limits),
            sources=frozenset({"json"}),
        )
        for metric, limits in LIMITS.items()
    )

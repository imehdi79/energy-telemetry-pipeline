"""A value that jumps further than the quantity can physically move.

Only continuous quantities are watched. Power is left out on purpose: a heat pump, a charger or a cloud
changes it by kilowatts within one reading, and the meter at the grid connection sees the sum of all of
that. Any limit that tolerates this is too wide to find anything. Frequency has its own detector.
"""

from collections import deque
from collections.abc import Sequence
from dataclasses import dataclass
from functools import partial
from statistics import median

from anomaly.detectors.base import Finding, Rule

WARM_UP_SAMPLES = 12
SETTLE_SAMPLES = 6
"""This many outliers in a row are a new operating point, not a spike."""
SMOOTHING = 0.3
NOISE_MULTIPLE = 8.0
WINSOR_MULTIPLE = 3.0
COOL_DOWN_S = 5 * 60
MAX_GAP_S = 2 * 3600
CRITICAL_SCORE = 2.0


@dataclass(frozen=True, slots=True)
class SpikeLimits:
    label: str
    unit: str
    min_jump: float
    """Never report less than this, however quiet the signal is."""
    drift_per_minute: float
    """Extra tolerance for the time since the last good reading, for sensors that report rarely."""


LIMITS: dict[str, SpikeLimits] = {
    # A charger or heat pump that starts moves the voltage by a few volts; EN 50160 allows 23 V in total.
    "voltage_v": SpikeLimits("Voltage", "V", min_jump=15.0, drift_per_minute=1.0),
    # Clouds move a module by a few degrees per minute; its thermal mass prevents steps.
    "module_temperature_c": SpikeLimits("Module temperature", "°C", min_jump=15.0, drift_per_minute=3.0),
    # Water circuits follow the compressor within minutes.
    "flow_temperature_c": SpikeLimits("Flow temperature", "°C", min_jump=15.0, drift_per_minute=3.0),
    "return_temperature_c": SpikeLimits("Return temperature", "°C", min_jump=15.0, drift_per_minute=3.0),
    # An open window or a shower is ordinary life.
    "temperature_c": SpikeLimits("Temperature", "°C", min_jump=8.0, drift_per_minute=0.3),
    "humidity_pct": SpikeLimits("Humidity", "%", min_jump=30.0, drift_per_minute=1.0),
}


class SpikeDetector:
    """Compares each value with an exponentially weighted level; the limit adapts to the sensor's noise."""

    def __init__(self, limits: SpikeLimits) -> None:
        self._limits = limits
        self._noise_floor = limits.min_jump / NOISE_MULTIPLE
        self._warm_up: list[float] = []
        self._level: float | None = None
        self._variance = 0.0
        self._last_good_at = 0.0
        self._outliers: deque[float] = deque(maxlen=SETTLE_SAMPLES)
        self._reported_at: float | None = None

    def observe(self, at: float, values: Sequence[float]) -> Finding | None:
        value = values[0]
        if at - self._last_good_at > MAX_GAP_S:
            self._restart()
        if self._level is None:
            self._learn(at, value)
            return None

        noise = max(self._variance**0.5, self._noise_floor)
        minutes = (at - self._last_good_at) / 60
        limit = NOISE_MULTIPLE * noise + self._limits.drift_per_minute * minutes
        deviation = value - self._level

        if abs(deviation) <= limit:
            self._outliers.clear()
            self._last_good_at = at
            self._level += SMOOTHING * deviation
            # Clipped, so that values just inside the limit cannot widen it step by step.
            clipped = min(abs(deviation), WINSOR_MULTIPLE * noise)
            self._variance += SMOOTHING * (clipped**2 - self._variance)
            return None

        expected = self._level
        self._outliers.append(value)
        if len(self._outliers) == SETTLE_SAMPLES:
            self._level = median(self._outliers)
            self._last_good_at = at
            self._outliers.clear()
        if self._reported_at is not None and at - self._reported_at < COOL_DOWN_S:
            return None
        self._reported_at = at
        return self._finding(value, expected, abs(deviation) / limit)

    def _restart(self) -> None:
        self._level = None
        self._warm_up.clear()
        self._outliers.clear()

    def _learn(self, at: float, value: float) -> None:
        self._last_good_at = at
        self._warm_up.append(value)
        if len(self._warm_up) < WARM_UP_SAMPLES:
            return
        # Medians, because a spike during the warm-up must not become the baseline.
        steps = [abs(b - a) for a, b in zip(self._warm_up, self._warm_up[1:], strict=False)]
        self._level = median(self._warm_up[-5:])
        self._variance = median(steps) ** 2
        self._warm_up.clear()

    def _finding(self, value: float, expected: float, score: float) -> Finding:
        label, unit = self._limits.label, self._limits.unit
        return Finding(
            severity="critical" if score >= CRITICAL_SCORE else "warning",
            value=value,
            expected=expected,
            score=score,
            message=f"{label} jumped to {value:.1f} {unit}, expected about {expected:.1f} {unit}",
        )


def rules() -> tuple[Rule, ...]:
    return tuple(
        Rule(kind="spike", inputs=(metric,), create=partial(SpikeDetector, limits))
        for metric, limits in LIMITS.items()
    )

"""A heat pump that turns electricity into too little heat.

The coefficient of performance (COP) is thermal power divided by electrical power. A healthy pump reaches
3 to 5, and about 2 on a very cold day. Starting up and defrosting push it down for a short time, which is
why the condition has to last.
"""

from collections.abc import Sequence

from anomaly.detectors.base import Finding, Rule

MIN_COP = 1.7
RECOVERED_COP = 2.0
CRITICAL_COP = 1.0
"""Below this an electric heater would do better."""
MIN_ELECTRICAL_W = 300.0
"""Below this only the pumps and the controller run, and the ratio means nothing."""
HOLD_S = 3 * 60
MIN_SAMPLES = 5
MAX_GAP_S = 5 * 60
COOL_DOWN_S = 3600
"""A faulty pump cycles on and off; one report per hour is enough."""
MAX_SCORE = 10.0


class LowCopDetector:
    """Judges the energy balance of the whole low stretch, so single noisy readings do not decide."""

    def __init__(self) -> None:
        self._since: float | None = None
        self._last_at = 0.0
        self._samples = 0
        self._thermal_sum = 0.0
        self._electrical_sum = 0.0
        self._reported_at: float | None = None

    def observe(self, at: float, values: Sequence[float]) -> Finding | None:
        thermal, electrical = values
        gap = at - self._last_at
        self._last_at = at

        running = electrical >= MIN_ELECTRICAL_W
        in_stretch = self._since is not None and gap <= MAX_GAP_S
        limit = RECOVERED_COP if in_stretch else MIN_COP
        if not running or thermal / electrical >= limit:
            self._since = None
            return None
        if self._since is None or not in_stretch:
            self._since = at
            self._samples = 0
            self._thermal_sum = 0.0
            self._electrical_sum = 0.0

        self._samples += 1
        self._thermal_sum += thermal
        self._electrical_sum += electrical
        held = at - self._since
        cop = self._thermal_sum / self._electrical_sum
        if held < HOLD_S or self._samples < MIN_SAMPLES or cop >= MIN_COP:
            return None
        if self._reported_at is not None and at - self._reported_at < COOL_DOWN_S:
            return None
        self._reported_at = at
        return Finding(
            severity="critical" if cop < CRITICAL_COP else "warning",
            value=thermal,
            expected=electrical * MIN_COP,
            score=min(MIN_COP / cop, MAX_SCORE) if cop > 0 else MAX_SCORE,
            message=f"COP of {cop:.1f} over {held / 60:.0f} minutes, at least {MIN_COP:.1f} expected",
        )


def rules() -> tuple[Rule, ...]:
    return (Rule(kind="low_cop", inputs=("thermal_power_w", "electrical_power_w"), create=LowCopDetector),)

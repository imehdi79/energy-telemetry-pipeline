"""The registry. A new detector is one module with a `rules()` function and one entry in `RULES`."""

from anomaly.detectors import flatline, grid_frequency, low_cop, spike
from anomaly.detectors.base import Detector, Finding, Rule

RULES: tuple[Rule, ...] = (
    *spike.rules(),
    *flatline.rules(),
    *low_cop.rules(),
    *grid_frequency.rules(),
)

__all__ = ["RULES", "Detector", "Finding", "Rule"]

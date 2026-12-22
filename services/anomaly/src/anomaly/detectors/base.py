from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Protocol

from anomaly.contracts import AnomalyKind, Severity, Source


@dataclass(frozen=True, slots=True)
class Finding:
    severity: Severity
    value: float
    expected: float | None
    score: float
    """How far past the limit the reading is, as a multiple of the limit: 1 is just at it."""
    message: str


class Detector(Protocol):
    """State for one device. The engine calls it with strictly increasing event times."""

    def observe(self, at: float, values: Sequence[float]) -> Finding | None:
        """`at` is event time in epoch seconds; `values` follow the order of `Rule.inputs`."""
        ...


@dataclass(frozen=True, slots=True)
class Rule:
    """Which detector to run on which metrics. It runs when a reading carries all of `inputs`."""

    kind: AnomalyKind
    inputs: tuple[str, ...]
    create: Callable[[], Detector]
    sources: frozenset[Source] = frozenset({"json", "enocean"})

    @property
    def metric(self) -> str:
        """The metric the anomaly is reported on."""
        return self.inputs[0]

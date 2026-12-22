"""Runs the rules over the readings of one partition. No I/O and no wall clock, except to stamp events."""

from collections import OrderedDict, defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime

from anomaly.contracts import AnomalyEvent, ReadingEvent, epoch_seconds
from anomaly.detectors import RULES, Detector, Rule
from anomaly.events import to_event

IDLE_AFTER_S = 6 * 3600
MAX_DEVICES = 50_000


@dataclass(slots=True)
class Slot:
    detector: Detector
    last_at: float = float("-inf")


@dataclass(slots=True)
class DeviceState:
    touched_at: float = 0.0
    slots: dict[Rule, Slot] = field(default_factory=dict)


class Engine:
    """Keeps the detector state of each device and drops it when the device has been silent for long.

    "Silent" is measured on the event time of the partition, so replaying old data behaves like live data.
    """

    def __init__(
        self,
        rules: Iterable[Rule] = RULES,
        *,
        idle_after_s: float = IDLE_AFTER_S,
        max_devices: int = MAX_DEVICES,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._rules_by_metric: dict[str, list[Rule]] = defaultdict(list)
        for rule in rules:
            self._rules_by_metric[rule.metric].append(rule)
        self._idle_after_s = idle_after_s
        self._max_devices = max_devices
        self._now = now
        self._watermark = float("-inf")
        # Least recently touched first, which makes eviction a look at the front.
        self._devices: OrderedDict[str, DeviceState] = OrderedDict()

    @property
    def device_count(self) -> int:
        return len(self._devices)

    def process(self, reading: ReadingEvent) -> list[AnomalyEvent]:
        at = epoch_seconds(reading.ts)
        self._watermark = max(self._watermark, at)
        state = self._touch(reading.deviceId)
        events: list[AnomalyEvent] = []
        for metric in reading.metrics:
            for rule in self._rules_by_metric.get(metric, ()):
                event = self._apply(rule, state, at, reading)
                if event is not None:
                    events.append(event)
        self._evict()
        return events

    def _apply(self, rule: Rule, state: DeviceState, at: float, reading: ReadingEvent) -> AnomalyEvent | None:
        if reading.source not in rule.sources or any(name not in reading.metrics for name in rule.inputs):
            return None
        slot = state.slots.get(rule)
        if slot is None:
            slot = state.slots[rule] = Slot(rule.create())
        if at <= slot.last_at:  # a duplicate or a late reading
            return None
        slot.last_at = at
        finding = slot.detector.observe(at, [reading.metrics[name] for name in rule.inputs])
        return None if finding is None else to_event(reading, rule.metric, rule.kind, finding, self._now())

    def _touch(self, device_id: str) -> DeviceState:
        state = self._devices.setdefault(device_id, DeviceState())
        state.touched_at = self._watermark
        self._devices.move_to_end(device_id)
        return state

    def _evict(self) -> None:
        while self._devices:
            oldest = next(iter(self._devices.values()))
            idle = self._watermark - oldest.touched_at > self._idle_after_s
            if not idle and len(self._devices) <= self._max_devices:
                return
            self._devices.popitem(last=False)

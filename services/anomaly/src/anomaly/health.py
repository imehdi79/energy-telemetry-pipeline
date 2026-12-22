"""What the health endpoints report. Written by the event loop, read by the HTTP threads."""

import time
from collections.abc import Callable

STALLED_AFTER_S = 30.0


class Health:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._last_beat = clock()
        self.ready = False
        """True while the consumer has joined its group and Kafka answers."""

    def beat(self) -> None:
        """Called regularly from the event loop, so a blocked loop shows up as missing beats."""
        self._last_beat = self._clock()

    @property
    def live(self) -> bool:
        return self._clock() - self._last_beat < STALLED_AFTER_S

"""What the service needs from Kafka, independent of the client library."""

from collections.abc import Callable, Mapping, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from typing import Protocol

from anomaly.contracts import AnomalyEvent


class StreamError(Exception):
    """Kafka refused or did not answer. Trying again later may work."""


@dataclass(frozen=True, slots=True)
class Record:
    partition: int
    offset: int
    value: bytes | None


class Stream(Protocol):
    """Every method raises `StreamError` when Kafka fails."""

    async def poll(self) -> Sequence[Record]:
        """The next records in partition order; empty after a short wait without any."""
        ...

    async def publish(self, events: Sequence[AnomalyEvent]) -> None:
        """Returns once all events are confirmed."""
        ...

    async def commit(self, next_offsets: Mapping[int, int]) -> None: ...

    async def ping(self) -> None: ...


type OnAssigned = Callable[[frozenset[int]], None]
"""Called with the partitions this instance owns after each rebalance."""

type Connect = Callable[[OnAssigned], AbstractAsyncContextManager[Stream]]

"""The processing loop: poll, detect, publish, commit, in that order."""

import asyncio
import logging
from collections.abc import Callable, Sequence
from contextlib import suppress

from pydantic import ValidationError

from anomaly.contracts import AnomalyEvent, ReadingEvent
from anomaly.engine import Engine
from anomaly.health import Health
from anomaly.metrics import Metrics
from anomaly.stream import Connect, Record, Stream, StreamError

log = logging.getLogger(__name__)

FIRST_RETRY_S = 0.5
LONGEST_RETRY_S = 15.0
PING_INTERVAL_S = 5.0


class _StoppedError(Exception):
    """A shutdown was requested while a batch could not be finished. Its offsets stay uncommitted."""


class AnomalyService:
    def __init__(
        self,
        connect: Connect,
        metrics: Metrics,
        health: Health,
        *,
        new_engine: Callable[[], Engine] = Engine,
        first_retry_s: float = FIRST_RETRY_S,
        ping_interval_s: float = PING_INTERVAL_S,
    ) -> None:
        self._connect = connect
        self._metrics = metrics
        self._health = health
        self._new_engine = new_engine
        self._first_retry_s = first_retry_s
        self._ping_interval_s = ping_interval_s
        self._engines: dict[int, Engine] = {}
        self._stop = asyncio.Event()
        self._connecting = False
        self._publishing_blocked = False

    def stop(self) -> None:
        self._stop.set()
        self._health.ready = False

    async def run(self) -> None:
        """Returns after `stop()`, once the batch in progress is committed and the group is left."""
        heartbeat = asyncio.create_task(self._heartbeat())
        stopping = asyncio.create_task(self._stop.wait())
        work = asyncio.create_task(self._work())
        try:
            await asyncio.wait({work, stopping}, return_when=asyncio.FIRST_COMPLETED)
            if self._connecting:
                # Joining the group can take as long as Kafka likes, and there is no batch to finish yet.
                work.cancel()
                with suppress(asyncio.CancelledError):
                    await work
            else:
                await work
        finally:
            heartbeat.cancel()
            stopping.cancel()

    async def _heartbeat(self) -> None:
        while True:
            self._health.beat()
            await asyncio.sleep(1)

    async def _work(self) -> None:
        """Connects again, with growing pauses, for as long as Kafka is unavailable."""
        delay = self._first_retry_s
        while not self._stop.is_set():
            try:
                self._connecting = True
                async with self._connect(self._keep_only) as stream:
                    self._connecting = False
                    delay = self._first_retry_s
                    log.info("connected to kafka")
                    await self._consume(stream)
            except _StoppedError:
                log.warning("stopped with an unfinished batch, it will be read again")
            except StreamError as error:
                self._connecting = False
                log.warning("kafka unavailable", extra={"reason": str(error), "retry_in_s": delay})
                delay = await self._pause(delay)

    async def _consume(self, stream: Stream) -> None:
        watch = asyncio.create_task(self._watch(stream))
        try:
            while not self._stop.is_set():
                records = await stream.poll()
                if records:
                    with self._metrics.processing_duration.time():
                        await self._process(stream, records)
        finally:
            watch.cancel()
            self._health.ready = False

    async def _process(self, stream: Stream, records: Sequence[Record]) -> None:
        events = [event for record in records for event in self._detect(record)]
        if events:
            await self._publish(stream, events)
        await stream.commit({record.partition: record.offset + 1 for record in records})
        self._metrics.tracked_devices.set(sum(engine.device_count for engine in self._engines.values()))

    def _detect(self, record: Record) -> list[AnomalyEvent]:
        try:
            reading = ReadingEvent.model_validate_json(record.value or b"")
        except ValidationError as error:
            self._skip(record, "; ".join(problem["msg"] for problem in error.errors()))
            return []
        engine = self._engines.get(record.partition)
        if engine is None:
            engine = self._engines[record.partition] = self._new_engine()
        try:
            events = engine.process(reading)
        except (ArithmeticError, ValueError) as error:
            # For example a value so large that its square overflows. It must not block the partition.
            self._skip(record, repr(error))
            return []
        self._metrics.readings_processed.inc()
        return events

    def _skip(self, record: Record, reason: str) -> None:
        self._metrics.invalid_records.inc()
        log.warning(
            "record skipped",
            extra={"partition": record.partition, "offset": record.offset, "reason": reason},
        )

    async def _publish(self, stream: Stream, events: Sequence[AnomalyEvent]) -> None:
        """Repeats until confirmed. The detectors have already moved on and would not find these again."""
        delay = self._first_retry_s
        while True:
            try:
                await stream.publish(events)
                break
            except StreamError as error:
                self._publishing_blocked = True
                self._health.ready = False
                if self._stop.is_set():
                    raise _StoppedError from error
                log.warning("publishing failed", extra={"reason": str(error), "retry_in_s": delay})
                delay = await self._pause(delay)
        self._publishing_blocked = False
        for event in events:
            self._metrics.detected.labels(kind=event.kind).inc()
            log.info(
                "anomaly detected",
                extra={"device_id": event.deviceId, "metric": event.metric, "kind": event.kind},
            )

    async def _watch(self, stream: Stream) -> None:
        """Polling returns nothing both when Kafka is quiet and when it is gone, so readiness asks."""
        while True:
            try:
                await stream.ping()
                self._health.ready = not (self._publishing_blocked or self._stop.is_set())
            except StreamError as error:
                self._health.ready = False
                log.warning("kafka does not answer", extra={"reason": str(error)})
            await asyncio.sleep(self._ping_interval_s)

    async def _pause(self, delay: float) -> float:
        """Waits, but not past a shutdown request, and returns the next delay."""
        with suppress(TimeoutError):
            await asyncio.wait_for(self._stop.wait(), delay)
        return min(delay * 2, LONGEST_RETRY_S)

    def _keep_only(self, partitions: frozenset[int]) -> None:
        """Another instance continues with the other partitions, so their state here would become stale."""
        self._engines = {number: engine for number, engine in self._engines.items() if number in partitions}

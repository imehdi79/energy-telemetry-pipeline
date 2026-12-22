"""The `Stream` on top of aiokafka."""

import asyncio
import logging
from collections.abc import AsyncIterator, Awaitable, Coroutine, Iterator, Mapping, Sequence
from contextlib import asynccontextmanager, contextmanager
from typing import Any, Protocol

from aiokafka import AIOKafkaConsumer, AIOKafkaProducer, ConsumerRebalanceListener, TopicPartition
from aiokafka.errors import CommitFailedError, IllegalStateError, KafkaError

from anomaly.contracts import AnomalyEvent
from anomaly.settings import Settings
from anomaly.stream import Connect, OnAssigned, Record, Stream, StreamError

log = logging.getLogger(__name__)

GROUP_ID = "anomaly-detector"
MAX_BATCH = 1000
POLL_TIMEOUT_MS = 1000
REQUEST_TIMEOUT_MS = 10_000
"""Shorter than the usual 30 s termination grace period, so a dead broker cannot block a shutdown."""
CALL_TIMEOUT_S = 10.0
PING_TIMEOUT_S = 3.0


class Consumer(Protocol):
    """The part of AIOKafkaConsumer in use; tests put a fake here."""

    async def getmany(
        self, *, timeout_ms: int, max_records: int
    ) -> Mapping[TopicPartition, Sequence[Any]]: ...
    async def commit(self, offsets: dict[TopicPartition, int]) -> None: ...
    def assignment(self) -> set[TopicPartition]: ...
    async def topics(self) -> set[str]: ...


class Producer(Protocol):
    async def send(self, topic: str, value: bytes, key: bytes) -> Awaitable[object]: ...


@contextmanager
def _translated_errors() -> Iterator[None]:
    try:
        yield
    except (KafkaError, OSError, TimeoutError) as error:
        raise StreamError(f"{type(error).__name__}: {error}") from error


class KafkaStream:
    def __init__(self, consumer: Consumer, producer: Producer, readings: str, anomalies: str) -> None:
        self._consumer = consumer
        self._producer = producer
        self._readings = readings
        self._anomalies = anomalies

    async def poll(self) -> Sequence[Record]:
        with _translated_errors():
            batches = await self._consumer.getmany(timeout_ms=POLL_TIMEOUT_MS, max_records=MAX_BATCH)
        return [
            Record(partition.partition, record.offset, record.value)
            for partition, records in batches.items()
            for record in records
        ]

    async def publish(self, events: Sequence[AnomalyEvent]) -> None:
        with _translated_errors():
            deliveries = [
                await self._producer.send(
                    self._anomalies, value=event.model_dump_json().encode(), key=event.deviceId.encode()
                )
                for event in events
            ]
            await asyncio.gather(*deliveries)

    async def commit(self, next_offsets: Mapping[int, int]) -> None:
        # A rebalance may have taken partitions away since the poll. Their new owner reads the records again.
        owned = self._consumer.assignment()
        partitions = {TopicPartition(self._readings, number): at for number, at in next_offsets.items()}
        offsets = {partition: at for partition, at in partitions.items() if partition in owned}
        if not offsets:
            return
        with _translated_errors():
            try:
                await asyncio.wait_for(self._consumer.commit(offsets), CALL_TIMEOUT_S)
            except (CommitFailedError, IllegalStateError):
                log.info("commit skipped, the group is rebalancing")

    async def ping(self) -> None:
        with _translated_errors():
            await asyncio.wait_for(self._consumer.topics(), PING_TIMEOUT_S)


class _AssignmentListener(ConsumerRebalanceListener):  # type: ignore[misc]
    def __init__(self, on_assigned: OnAssigned) -> None:
        self._on_assigned = on_assigned

    def on_partitions_revoked(self, revoked: Sequence[TopicPartition]) -> None:
        """Nothing to do: every rebalance revokes everything first, and most of it comes straight back."""

    def on_partitions_assigned(self, assigned: Sequence[TopicPartition]) -> None:
        numbers = frozenset(partition.partition for partition in assigned)
        log.info("partitions assigned", extra={"partitions": sorted(numbers)})
        self._on_assigned(numbers)


async def _finished(closing: Coroutine[Any, Any, None]) -> bool:
    """Whether `closing` succeeded in time. It runs as a task of its own, because aiokafka lets the
    `CancelledError` of its inner tasks escape, which would look like a cancellation of this service."""
    task = asyncio.create_task(closing)
    await asyncio.wait({task}, timeout=CALL_TIMEOUT_S)
    if not task.done():
        task.cancel()
        return False
    return not task.cancelled() and task.exception() is None


async def _close(consumer: AIOKafkaConsumer, producer: AIOKafkaProducer) -> None:
    # Stopping the consumer leaves the group, so another instance takes over without waiting.
    if not await _finished(consumer.stop()):
        log.warning("consumer did not close cleanly")
        # `stop` gave up before it got here, and calling it again does nothing.
        await _finished(consumer._client.close())
    if not await _finished(producer.stop()):
        log.warning("producer did not close cleanly")


def kafka_connector(settings: Settings) -> Connect:
    brokers = [broker.strip() for broker in settings.kafka_brokers.split(",")]

    @asynccontextmanager
    async def connect(on_assigned: OnAssigned) -> AsyncIterator[Stream]:
        # No idempotent producer: a repeated anomaly has the same id, and order between them means nothing.
        producer = AIOKafkaProducer(
            bootstrap_servers=brokers,
            client_id="anomaly",
            acks="all",
            linger_ms=5,
            request_timeout_ms=REQUEST_TIMEOUT_MS,
        )
        consumer = AIOKafkaConsumer(
            bootstrap_servers=brokers,
            client_id="anomaly",
            group_id=GROUP_ID,
            enable_auto_commit=False,
            auto_offset_reset="earliest",
            request_timeout_ms=REQUEST_TIMEOUT_MS,
        )
        consumer.subscribe([settings.readings_topic], listener=_AssignmentListener(on_assigned))
        try:
            with _translated_errors():
                await producer.start()
                await consumer.start()
            yield KafkaStream(consumer, producer, settings.readings_topic, settings.anomalies_topic)
        finally:
            await _close(consumer, producer)

    return connect

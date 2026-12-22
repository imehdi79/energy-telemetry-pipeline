"""The loop and the Kafka adapter together, on a fake consumer and producer."""

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass, field

from aiokafka import TopicPartition
from aiokafka.errors import CommitFailedError, KafkaConnectionError, KafkaTimeoutError

from anomaly.contracts import ANOMALIES_TOPIC, READINGS_TOPIC
from anomaly.health import Health
from anomaly.kafka import KafkaStream
from anomaly.metrics import Metrics
from anomaly.service import AnomalyService
from anomaly.stream import OnAssigned, Stream, StreamError

from .helpers import payload


@dataclass
class FakeRecord:
    offset: int
    value: bytes | None


@dataclass
class FakeKafka:
    """Consumer and producer in one, so that `log` shows the order of confirmations and commits."""

    partitions: dict[int, list[FakeRecord]]
    owned: set[int] = field(default_factory=lambda: {0, 1})
    log: list[str] = field(default_factory=list)
    sent: list[tuple[str, bytes, dict[str, object]]] = field(default_factory=list)
    committed: dict[int, int] = field(default_factory=dict)
    failing_sends: int = 0
    failing_commits: list[Exception] = field(default_factory=list)
    reachable: bool = True
    positions: dict[int, int] = field(default_factory=dict)
    connections: int = 0

    async def getmany(
        self, *, timeout_ms: int, max_records: int
    ) -> Mapping[TopicPartition, Sequence[FakeRecord]]:
        await asyncio.sleep(0.001)
        batch = {}
        for number, records in self.partitions.items():
            position = self.positions.get(number, self.committed.get(number, 0))
            if fresh := records[position : position + max_records]:
                batch[TopicPartition(READINGS_TOPIC, number)] = fresh
                self.positions[number] = position + len(fresh)
        return batch

    async def commit(self, offsets: dict[TopicPartition, int]) -> None:
        if self.failing_commits:
            raise self.failing_commits.pop(0)
        self.log.append("commit")
        self.committed |= {partition.partition: offset for partition, offset in offsets.items()}

    def assignment(self) -> set[TopicPartition]:
        return {TopicPartition(READINGS_TOPIC, number) for number in self.owned}

    async def topics(self) -> set[str]:
        if not self.reachable:
            raise KafkaConnectionError("gone")
        return set()

    async def send(self, topic: str, value: bytes, key: bytes) -> Awaitable[object]:
        async def confirm() -> None:
            await asyncio.sleep(0.001)
            if self.failing_sends:
                self.failing_sends -= 1
                raise KafkaTimeoutError
            self.log.append("confirmed")
            self.sent.append((topic, key, json.loads(value)))

        return confirm()

    @asynccontextmanager
    async def connect(self, on_assigned: OnAssigned) -> AsyncIterator[Stream]:
        self.connections += 1
        self.positions.clear()
        on_assigned(frozenset(self.owned))
        yield KafkaStream(self, self, READINGS_TOPIC, ANOMALIES_TOPIC)
        self.log.append("left")


def records(*values: bytes | None) -> list[FakeRecord]:
    return [FakeRecord(offset, value) for offset, value in enumerate(values)]


NORMAL = payload(0, {"frequency_hz": 50.0})
LOW = payload(10, {"frequency_hz": 49.5})


class Running:
    def __init__(self, kafka: FakeKafka) -> None:
        self.metrics, self.health = Metrics(), Health()
        self.service = AnomalyService(
            kafka.connect, self.metrics, self.health, first_retry_s=0.001, ping_interval_s=0.001
        )
        self.task = asyncio.create_task(self.service.run())

    async def until(self, condition: Callable[[], bool]) -> None:
        async with asyncio.timeout(5):
            while not condition():
                await asyncio.sleep(0.001)

    async def stop(self) -> None:
        self.service.stop()
        await asyncio.wait_for(self.task, 5)

    def count(self, name: str, **labels: str) -> float | None:
        return self.metrics.registry.get_sample_value(name, labels)


async def test_commits_only_after_the_anomalies_are_confirmed() -> None:
    kafka = FakeKafka({0: records(NORMAL, LOW), 1: records(payload(0, {"voltage_v": 230}, device="other"))})
    running = Running(kafka)
    await running.until(lambda: kafka.committed == {0: 2, 1: 1})
    await running.stop()
    assert kafka.log == ["confirmed", "commit", "left"]
    [(topic, key, event)] = kafka.sent
    assert (topic, key) == (ANOMALIES_TOPIC, b"ulm-meter-1")
    assert (event["kind"], event["metric"]) == ("grid_frequency", "frequency_hz")
    assert running.count("anomaly_readings_processed_total") == 3
    assert running.count("anomaly_detected_total", kind="grid_frequency") == 1


async def test_unreadable_records_are_counted_and_skipped() -> None:
    huge = payload(0, {"voltage_v": 1e200}, device="broken")
    noise = [payload(i, {"voltage_v": 1e200 * (-1) ** i}, device="broken") for i in range(1, 20)]
    kafka = FakeKafka({0: records(b"{", None, b'{"v":1}', b"\xff", huge, *noise, LOW)})
    running = Running(kafka)
    await running.until(lambda: kafka.committed == {0: 25})
    await running.stop()
    assert "ulm-meter-1" in [event["deviceId"] for _, _, event in kafka.sent]
    invalid = running.count("anomaly_invalid_records_total")
    assert invalid is not None
    assert invalid > 4


async def test_publishing_is_repeated_until_confirmed() -> None:
    kafka = FakeKafka({0: records(NORMAL, LOW)}, failing_sends=3)
    running = Running(kafka)
    await running.until(lambda: kafka.committed == {0: 2})
    await running.until(lambda: running.health.ready)
    await running.stop()
    assert len(kafka.sent) == 1
    assert kafka.connections == 1


async def test_a_stop_while_publishing_fails_leaves_the_batch_uncommitted() -> None:
    kafka = FakeKafka({0: records(NORMAL, LOW)}, failing_sends=1_000_000)
    running = Running(kafka)
    await running.until(lambda: kafka.failing_sends < 999_998)
    assert not running.health.ready
    await running.stop()
    assert kafka.committed == {}


async def test_a_failed_commit_reconnects_without_reporting_twice() -> None:
    kafka = FakeKafka({0: records(NORMAL, LOW)}, failing_commits=[KafkaConnectionError("gone")])
    running = Running(kafka)
    await running.until(lambda: kafka.committed == {0: 2})
    await running.stop()
    assert kafka.connections == 2
    assert len(kafka.sent) == 1


async def test_a_rebalance_during_a_batch_is_not_an_error() -> None:
    kafka = FakeKafka({0: records(NORMAL), 1: records(LOW)}, failing_commits=[CommitFailedError()])
    running = Running(kafka)
    await running.until(lambda: not kafka.failing_commits)
    kafka.owned = {1}
    kafka.partitions[1].append(FakeRecord(1, payload(20, {"frequency_hz": 50.0})))
    kafka.partitions[0].append(FakeRecord(1, payload(20, {"frequency_hz": 50.0})))
    await running.until(lambda: kafka.committed == {1: 2})
    await running.stop()
    assert kafka.connections == 1


async def test_readiness_follows_kafka() -> None:
    kafka = FakeKafka({})
    running = Running(kafka)
    await running.until(lambda: running.health.ready)
    kafka.reachable = False
    await running.until(lambda: not running.health.ready)
    kafka.reachable = True
    await running.until(lambda: running.health.ready)
    await running.stop()
    assert not running.health.ready


async def test_waits_for_kafka_at_start_and_can_be_stopped_meanwhile() -> None:
    attempts = 0

    @asynccontextmanager
    async def connect(_: OnAssigned) -> AsyncIterator[Stream]:
        nonlocal attempts
        attempts += 1
        if attempts < 4:
            raise StreamError("refused")
        await asyncio.Event().wait()  # joining the group never ends
        yield KafkaStream(FakeKafka({}), FakeKafka({}), READINGS_TOPIC, ANOMALIES_TOPIC)

    service = AnomalyService(connect, Metrics(), Health(), first_retry_s=0.001)
    task = asyncio.create_task(service.run())
    async with asyncio.timeout(5):
        while attempts < 4:
            await asyncio.sleep(0.001)
    service.stop()
    await asyncio.wait_for(task, 5)

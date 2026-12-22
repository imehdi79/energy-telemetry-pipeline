"""The real process against a real broker. Runs only when TEST_KAFKA_BROKERS is set."""

import asyncio
import json
import os
import signal
import socket
import sys
import urllib.error
import urllib.request
from uuid import uuid4

import pytest
from aiokafka import AIOKafkaConsumer, AIOKafkaProducer, TopicPartition
from aiokafka.admin import AIOKafkaAdminClient, NewTopic

from anomaly.contracts import ANOMALIES_TOPIC, READINGS_TOPIC
from anomaly.kafka import GROUP_ID

from .helpers import payload

BROKERS = os.environ.get("TEST_KAFKA_BROKERS", "")
pytestmark = pytest.mark.skipif(not BROKERS, reason="TEST_KAFKA_BROKERS is not set")


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port: int = probe.getsockname()[1]
        return port


def is_ready(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health/ready", timeout=2):
            return True
    except (urllib.error.URLError, OSError):
        return False


async def test_from_reading_to_anomaly_to_a_clean_exit() -> None:
    prefix = f"test-{uuid4().hex[:8]}."
    readings, anomalies = prefix + READINGS_TOPIC, prefix + ANOMALIES_TOPIC
    port = free_port()
    admin = AIOKafkaAdminClient(bootstrap_servers=BROKERS)
    producer = AIOKafkaProducer(bootstrap_servers=BROKERS)
    # Shares the group only to read its offsets; it assigns partitions itself and never joins.
    observer = AIOKafkaConsumer(bootstrap_servers=BROKERS, group_id=GROUP_ID, enable_auto_commit=False)
    results = AIOKafkaConsumer(bootstrap_servers=BROKERS, auto_offset_reset="earliest")
    service = None
    await admin.start()
    try:
        await admin.create_topics([NewTopic(readings, 2, 1), NewTopic(anomalies, 1, 1)])
        await asyncio.gather(producer.start(), observer.start(), results.start())
        environment = os.environ | {
            "KAFKA_BROKERS": BROKERS,
            "KAFKA_TOPIC_PREFIX": prefix,
            "HTTP_PORT": str(port),
        }
        service = await asyncio.create_subprocess_exec(sys.executable, "-m", "anomaly", env=environment)

        voltages = [230 + 0.1 * (i % 5) for i in range(30)] + [300.0]
        for index, volts in enumerate(voltages):
            message = payload(10 * index, {"voltage_v": volts}, device="it-meter")
            await producer.send_and_wait(readings, message, key=b"it-meter", partition=1)

        results.assign([TopicPartition(anomalies, 0)])
        async with asyncio.timeout(30):
            record = await results.getone()
            while not await asyncio.to_thread(is_ready, port):
                await asyncio.sleep(0.2)
        event = json.loads(record.value)
        assert record.key == b"it-meter"
        assert (event["kind"], event["metric"], event["value"]) == ("spike", "voltage_v", 300.0)

        service.send_signal(signal.SIGTERM)
        assert await asyncio.wait_for(service.wait(), 20) == 0
        source = TopicPartition(readings, 1)
        observer.assign([source])
        assert await observer.committed(source) == len(voltages)
    finally:
        if service is not None and service.returncode is None:
            service.kill()
            await service.wait()
        await asyncio.gather(producer.stop(), observer.stop(), results.stop())
        await admin.delete_topics([readings, anomalies])
        await admin.close()

import asyncio
import logging
import os
import signal
import sys

from pydantic import ValidationError

from anomaly.health import Health
from anomaly.http import http_server
from anomaly.kafka import kafka_connector
from anomaly.logs import configure_logging
from anomaly.metrics import Metrics
from anomaly.service import AnomalyService
from anomaly.settings import Settings

log = logging.getLogger("anomaly")


async def run(settings: Settings) -> None:
    metrics = Metrics()
    health = Health()
    service = AnomalyService(kafka_connector(settings), metrics, health)
    loop = asyncio.get_running_loop()
    for signal_number in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(signal_number, service.stop)
    with http_server(settings.http_port, health, metrics.registry) as port:
        log.info("started", extra={"port": port, "topic": settings.readings_topic})
        await service.run()
    log.info("stopped")


def main() -> int:
    try:
        settings = Settings.from_env(os.environ)
    except ValidationError as error:
        problems = (f"{str(item['loc'][0]).upper()}: {item['msg']}" for item in error.errors())
        print("invalid settings: " + "; ".join(problems), file=sys.stderr)
        return 2
    configure_logging(settings.log_level)
    asyncio.run(run(settings))
    return 0


if __name__ == "__main__":
    sys.exit(main())

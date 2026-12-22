"""One JSON object per line on stdout."""

import json
import logging
import sys
from datetime import UTC, datetime

from anomaly.contracts import utc_timestamp

_STANDARD_ATTRIBUTES = frozenset(vars(logging.makeLogRecord({}))) | {"message", "asctime", "taskName"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, object] = {
            "level": record.levelname.lower(),
            "time": utc_timestamp(datetime.fromtimestamp(record.created, UTC)),
            "service": "anomaly",
            "logger": record.name,
            "msg": record.getMessage(),
        }
        entry |= {key: value for key, value in vars(record).items() if key not in _STANDARD_ATTRIBUTES}
        if record.exc_info:
            entry["error"] = self.formatException(record.exc_info)
        return json.dumps(entry, default=str)


def configure_logging(level: str) -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    logging.basicConfig(level=level, handlers=[handler], force=True)
    if level != "DEBUG":
        # While a broker is away aiokafka logs several errors per attempt, ten times a second. The service
        # logs the same outage once per retry, and everything fatal reaches it as an exception.
        logging.getLogger("aiokafka").setLevel(logging.CRITICAL)

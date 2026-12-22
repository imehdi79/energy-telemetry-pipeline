"""Python side of `packages/contracts`: only the fields and checks this service depends on."""

from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, FiniteFloat

READINGS_TOPIC = "telemetry.readings.v1"
ANOMALIES_TOPIC = "telemetry.anomalies.v1"

AnomalyKind = Literal["spike", "flatline", "low_cop", "grid_frequency"]
Source = Literal["json", "enocean"]
Severity = Literal["info", "warning", "critical"]

UTC_TIMESTAMP_PATTERN = r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$"


def epoch_seconds(timestamp: str) -> float:
    return datetime.fromisoformat(timestamp).timestamp()


def utc_timestamp(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _must_be_a_real_date(value: str) -> str:
    epoch_seconds(value)
    return value


Identifier = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
UtcTimestamp = Annotated[str, Field(pattern=UTC_TIMESTAMP_PATTERN), AfterValidator(_must_be_a_real_date)]


class ReadingEvent(BaseModel):
    """Unknown fields and metrics are ignored, so the producer can add some without breaking this service."""

    model_config = ConfigDict(strict=True, frozen=True)

    v: Literal[1]
    siteId: Identifier  # noqa: N815
    deviceId: Identifier  # noqa: N815
    source: Source
    ts: UtcTimestamp
    metrics: dict[str, FiniteFloat]


class AnomalyEvent(BaseModel):
    model_config = ConfigDict(strict=True, frozen=True)

    v: Literal[1] = 1
    id: str
    siteId: Identifier  # noqa: N815
    deviceId: Identifier  # noqa: N815
    metric: str
    kind: AnomalyKind
    severity: Severity
    ts: UtcTimestamp
    value: FiniteFloat
    expected: FiniteFloat | None
    score: FiniteFloat | None
    message: str
    detectedAt: UtcTimestamp  # noqa: N815

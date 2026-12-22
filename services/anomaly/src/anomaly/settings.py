"""Settings from environment variables, checked once at start."""

from collections.abc import Mapping

from pydantic import BaseModel, ConfigDict, Field, field_validator

from anomaly.contracts import ANOMALIES_TOPIC, READINGS_TOPIC

# The Node services accept these names as well, so one LOG_LEVEL works for all of them.
LOG_LEVELS = {
    "trace": "DEBUG",
    "debug": "DEBUG",
    "info": "INFO",
    "warn": "WARNING",
    "warning": "WARNING",
    "error": "ERROR",
    "fatal": "CRITICAL",
}


class Settings(BaseModel):
    model_config = ConfigDict(frozen=True)

    kafka_brokers: str = Field(default="localhost:9092", min_length=1)
    kafka_topic_prefix: str = Field(default="", pattern=r"^[A-Za-z0-9._-]*$")
    http_port: int = Field(default=4003, ge=0, le=65535)
    log_level: str = "INFO"

    @field_validator("log_level", mode="before")
    @classmethod
    def _known_level(cls, value: str) -> str:
        level = LOG_LEVELS.get(value.lower())
        if level is None:
            raise ValueError(f"expected one of {', '.join(LOG_LEVELS)}")
        return level

    @property
    def readings_topic(self) -> str:
        return self.kafka_topic_prefix + READINGS_TOPIC

    @property
    def anomalies_topic(self) -> str:
        return self.kafka_topic_prefix + ANOMALIES_TOPIC

    @classmethod
    def from_env(cls, env: Mapping[str, str]) -> "Settings":
        """An empty variable counts as unset, which is what Compose passes for `${NAME:-}`."""
        given = {name: env[name.upper()] for name in cls.model_fields if env.get(name.upper())}
        return cls.model_validate(given)

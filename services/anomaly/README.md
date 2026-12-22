# anomaly

Reads `telemetry.readings.v1`, looks for four kinds of anomalies, and writes `telemetry.anomalies.v1`.
Topics, settings and metric names are listed in [docs/architecture.md](../../docs/architecture.md).

| Kind             | Reported when                                                            | Metrics                                                               |
| ---------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `spike`          | A value jumps further than the quantity can physically move              | voltage, humidity, and module, flow, return and room temperature      |
| `flatline`       | Exactly the same value for 4 minutes, in at least 10 readings            | voltage, grid frequency and temperature, but not from EnOcean sensors |
| `low_cop`        | A heat pump gives less than 1.7 times its electrical power for 3 minutes | thermal and electrical power, while the compressor runs               |
| `grid_frequency` | Outside 49.8 to 50.2 Hz (warning) or 49.0 to 51.0 Hz (critical)          | grid frequency                                                        |

The limits and the reasons for them are at the top of each module in `src/anomaly/detectors`. Power has no
spike detection: heat pumps, chargers and clouds change it by kilowatts within one reading.

`score` says how far past the limit a reading is, as a multiple of the limit.

## Development

```sh
python -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
ruff check . && ruff format --check . && mypy && pytest
TEST_KAFKA_BROKERS=localhost:9092 pytest tests/test_integration.py
KAFKA_BROKERS=localhost:9092 python -m anomaly
```

`KAFKA_TOPIC_PREFIX` is put in front of both topic names, which keeps test runs apart. `tests/fixtures`
holds four hours of simulator output; `generate.mjs` writes it again.

## Known limits

- State is in memory. After a restart the detectors warm up again (12 readings for `spike`), and an anomaly
  that was in progress can be reported a second time.
- Late readings are stored by the writer but not judged here.
- The limits are set per metric, not learned per site.

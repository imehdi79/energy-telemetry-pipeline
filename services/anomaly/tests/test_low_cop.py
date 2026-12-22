from anomaly.detectors.low_cop import LowCopDetector

from .helpers import observe_all

HEALTHY = (9000.0, 2500.0)
FAULTY = (2250.0, 2500.0)
STANDBY = (0.0, 12.0)


def test_a_lasting_low_cop_is_reported_once() -> None:
    [(index, finding)] = observe_all(LowCopDetector(), [HEALTHY] * 30 + [FAULTY] * 200)
    assert index == 30 + 18
    assert finding.severity == "critical"
    assert finding.value == 2250
    assert finding.expected == 2500 * 1.7
    assert "COP of 0.9" in finding.message


def test_between_one_and_the_limit_is_a_warning() -> None:
    [(_, finding)] = observe_all(LowCopDetector(), [(3500.0, 2500.0)] * 60)
    assert finding.severity == "warning"


def test_no_heat_at_all_has_a_finite_score() -> None:
    [(_, finding)] = observe_all(LowCopDetector(), [(0.0, 2500.0)] * 60)
    assert finding.score == 10


def test_cycling_start_up_and_short_defrosting_are_normal() -> None:
    start_up = [(500.0 * step, 2500.0) for step in range(12)]  # two minutes until the heat arrives
    defrosting = [(0.0, 1500.0)] * 15
    cycle = [*start_up, *[HEALTHY] * 60, *defrosting, *[HEALTHY] * 60, *[STANDBY] * 90]
    assert observe_all(LowCopDetector(), cycle * 10) == []


def test_standby_consumption_is_not_judged() -> None:
    assert observe_all(LowCopDetector(), [STANDBY] * 500) == []


def test_a_cold_day_with_a_modest_cop_is_normal() -> None:
    assert observe_all(LowCopDetector(), [(5000.0, 2700.0)] * 500) == []


def test_one_good_reading_in_between_does_not_hide_the_fault() -> None:
    samples = [FAULTY] * 10 + [(4700.0, 2500.0)] + [FAULTY] * 15
    assert len(observe_all(LowCopDetector(), samples)) == 1


def test_a_faulty_pump_that_cycles_is_reported_once_per_hour() -> None:
    cycle = [FAULTY] * 60 + [STANDBY] * 60  # 20 minutes
    assert len(observe_all(LowCopDetector(), cycle * 9)) == 3

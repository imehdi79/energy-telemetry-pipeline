import { METRICS } from '@etp/contracts';
import type { AnomalyEvent, Metric, ReadingEvent } from '@etp/contracts';

/**
 * The rules of services/anomaly, reduced to what a browser demo needs: same limits and wording, but without
 * the handling of restarts, late data and changed operating points.
 */
type Finding = Pick<
  AnomalyEvent,
  'kind' | 'metric' | 'severity' | 'value' | 'expected' | 'score' | 'message'
>;
type Values = ReadingEvent['metrics'];
type Rule = (at: number, values: Values) => Finding | null;

const MINUTE = 60_000;

const MIN_JUMP: Partial<Record<Metric, number>> = {
  voltage_v: 15,
  module_temperature_c: 15,
  temperature_c: 8,
};

function spike(metric: Metric, minJump: number): Rule {
  let level: number | null = null;
  let reportedAt = -Infinity;
  return (at, values) => {
    const value = values[metric];
    if (value === undefined) return null;
    if (level === null) {
      level = value;
      return null;
    }
    const expected = level;
    const deviation = Math.abs(value - expected);
    if (deviation <= minJump) {
      level += 0.3 * (value - level);
      return null;
    }
    if (at - reportedAt < 15 * MINUTE) return null;
    reportedAt = at;
    const { label, unit } = METRICS[metric];
    return {
      kind: 'spike',
      metric,
      severity: deviation >= 2 * minJump ? 'critical' : 'warning',
      value,
      expected,
      score: deviation / minJump,
      message: `${label} jumped to ${value.toFixed(1)} ${unit}, expected about ${expected.toFixed(1)} ${unit}`,
    };
  };
}

function flatline(metric: Metric, holdMs: number): Rule {
  let held: number | undefined;
  let since = 0;
  let samples = 0;
  let reported = false;
  return (at, values) => {
    const value = values[metric];
    if (value === undefined) return null;
    if (value !== held) {
      held = value;
      since = at;
      samples = 0;
      reported = false;
    }
    samples += 1;
    if (reported || samples < 10 || at - since < holdMs) return null;
    reported = true;
    const { label, unit } = METRICS[metric];
    const minutes = Math.round((at - since) / MINUTE);
    return {
      kind: 'flatline',
      metric,
      severity: 'warning',
      value,
      expected: null,
      score: (at - since) / holdMs,
      message: `${label} has been exactly ${value} ${unit} for ${minutes} minutes`,
    };
  };
}

function lowCop(): Rule {
  let since: number | null = null;
  let thermalSum = 0;
  let electricalSum = 0;
  let reportedAt = -Infinity;
  return (at, { thermal_power_w: thermal, electrical_power_w: electrical }) => {
    if (thermal === undefined || electrical === undefined) return null;
    if (electrical < 300 || thermal / electrical >= 1.7) {
      since = null;
      return null;
    }
    if (since === null) {
      since = at;
      thermalSum = 0;
      electricalSum = 0;
    }
    thermalSum += thermal;
    electricalSum += electrical;
    if (at - since < 5 * MINUTE || at - reportedAt < 60 * MINUTE) return null;
    reportedAt = at;
    const cop = thermalSum / electricalSum;
    return {
      kind: 'low_cop',
      metric: 'thermal_power_w',
      severity: cop < 1 ? 'critical' : 'warning',
      value: thermal,
      expected: electrical * 1.7,
      score: cop > 0.17 ? 1.7 / cop : 10,
      message: `COP of ${cop.toFixed(1)} over ${Math.round((at - since) / MINUTE)} minutes, at least 1.7 expected`,
    };
  };
}

function gridFrequency(): Rule {
  let outside = false;
  return (_at, { frequency_hz: value }) => {
    if (value === undefined) return null;
    const deviation = Math.abs(value - 50);
    const wasOutside = outside;
    // Falls back only well inside the band, so a value that hovers at the limit is reported once.
    outside = deviation > (wasOutside ? 0.15 : 0.2);
    if (!outside || wasOutside) return null;
    const above = value > 50;
    return {
      kind: 'grid_frequency',
      metric: 'frequency_hz',
      severity: deviation > 1 ? 'critical' : 'warning',
      value,
      expected: 50,
      score: deviation / 0.2,
      message: `Grid frequency of ${value.toFixed(2)} Hz is ${above ? 'above 50.2' : 'below 49.8'} Hz`,
    };
  };
}

function rulesFor(event: ReadingEvent): Rule[] {
  const rules: Rule[] = [];
  for (const metric of Object.keys(event.metrics) as Metric[]) {
    const minJump = MIN_JUMP[metric];
    if (minJump !== undefined) rules.push(spike(metric, minJump));
  }
  if (event.metrics.voltage_v !== undefined) rules.push(flatline('voltage_v', 5 * MINUTE));
  if (event.metrics.frequency_hz !== undefined) rules.push(gridFrequency());
  if (event.metrics.thermal_power_w !== undefined) rules.push(lowCop());
  return rules;
}

export class Detector {
  private readonly rules = new Map<string, Rule[]>();

  process(event: ReadingEvent, detectedAt: string): AnomalyEvent[] {
    let rules = this.rules.get(event.deviceId);
    if (!rules) this.rules.set(event.deviceId, (rules = rulesFor(event)));
    const at = Date.parse(event.ts);
    const { siteId, deviceId, ts } = event;
    return rules.flatMap((rule) => {
      const finding = rule(at, event.metrics);
      if (!finding) return [];
      const id = `${deviceId}/${finding.metric}/${finding.kind}/${ts}`;
      return [{ v: 1 as const, id, siteId, deviceId, ts, detectedAt, ...finding }];
    });
  }
}

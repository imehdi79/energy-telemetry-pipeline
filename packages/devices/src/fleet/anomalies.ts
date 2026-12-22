import type { AnomalyKind, DeviceType, Metric } from '@etp/contracts';
import { round } from '../math.js';
import { MINUTE_MS } from '../models/time.js';
import type { Metrics } from '../types.js';

export interface AnomalyOptions {
  /** Expected number of faults per hour over the whole fleet. */
  perHour: number;
  kinds?: readonly AnomalyKind[];
}

export interface ActiveAnomaly {
  kind: AnomalyKind;
  deviceId: string;
  metric: Metric;
  /** Value of the metric when the fault began. */
  startValue: number;
  /** +1 or -1. */
  direction: number;
  /** The last moment at which readings are falsified. */
  untilMs: number;
}

interface AnomalyDefinition {
  /** Metrics that can show this fault. None of them takes part in the site's power balance. */
  targets: Partial<Record<DeviceType, readonly Metric[]>>;
  /** How long the fault lasts, `[min, max]`. Zero is a single reading. */
  minutes: readonly [number, number];
  possible?(metrics: Metrics): boolean;
  apply(metrics: Metrics, anomaly: ActiveAnomaly): Metrics;
}

const SPIKE_SIZE: Metrics = { voltage_v: 70, module_temperature_c: 30, temperature_c: 25 };
/** Less than electric heating would give: the refrigerant circuit is broken. */
const FAULTY_COP = 0.9;

const isHeating = (metrics: Metrics) =>
  (metrics.thermal_power_w ?? 0) > 0 && (metrics.electrical_power_w ?? 0) > 500;

export const ANOMALIES: Record<AnomalyKind, AnomalyDefinition> = {
  spike: {
    targets: {
      smart_meter: ['voltage_v'],
      solar_inverter: ['module_temperature_c'],
      environment_sensor: ['temperature_c'],
    },
    minutes: [0, 0],
    apply: (metrics, { metric, direction }) => ({
      ...metrics,
      [metric]: round(metrics[metric]! + direction * SPIKE_SIZE[metric]!, 1),
    }),
  },
  flatline: {
    targets: { smart_meter: ['voltage_v'] },
    minutes: [8, 12],
    apply: (metrics, { metric, startValue }) => ({ ...metrics, [metric]: startValue }),
  },
  low_cop: {
    targets: { heat_pump: ['thermal_power_w'] },
    // Long enough to cover one full run of the compressor.
    minutes: [30, 45],
    possible: isHeating,
    apply: (metrics) =>
      isHeating(metrics)
        ? { ...metrics, thermal_power_w: round(metrics.electrical_power_w! * FAULTY_COP, 0) }
        : metrics,
  },
  grid_frequency: {
    targets: { smart_meter: ['frequency_hz'] },
    minutes: [1, 2],
    apply: (metrics, { direction }) => ({
      ...metrics,
      frequency_hz: round(metrics.frequency_hz! + direction * 0.35, 3),
    }),
  },
};

export interface Candidate {
  deviceId: string;
  type: DeviceType;
  metrics: Metrics;
}

const pick = <T>(items: readonly T[], random: () => number): T | undefined =>
  items[Math.floor(random() * items.length)];

/** Chooses a device that can show this fault right now. Undefined if there is none at the moment. */
export function startAnomaly(
  kind: AnomalyKind,
  candidates: readonly Candidate[],
  nowMs: number,
  random: () => number,
): ActiveAnomaly | undefined {
  const { targets, minutes, possible } = ANOMALIES[kind];
  const target = pick(
    candidates.flatMap(({ deviceId, type, metrics }) =>
      (targets[type] ?? [])
        .filter((metric) => metrics[metric] !== undefined && (possible?.(metrics) ?? true))
        .map((metric) => ({ deviceId, metric, startValue: metrics[metric]! })),
    ),
    random,
  );
  if (!target) return undefined;
  const [min, max] = minutes;
  return {
    kind,
    ...target,
    direction: random() < 0.5 ? -1 : 1,
    untilMs: nowMs + (min + random() * (max - min)) * MINUTE_MS,
  };
}

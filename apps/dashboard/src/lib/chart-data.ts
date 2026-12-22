import type { FleetPowerDto, Metric, SeriesDto } from '@etp/contracts';
import type { ChartData } from '../chart/types';
import { toMillis } from './format';
import type { PowerNow } from './power';
import { BUCKET_MS } from './ranges';

const MINUTE = 60_000;

/** Sensors on a battery report every few minutes, so short pauses are normal. */
export const maxGapFor = (resolution: SeriesDto['resolution']): number =>
  Math.max(5 * MINUTE, BUCKET_MS[resolution] * 2.5);

interface FleetSeries {
  field: keyof PowerNow;
  label: string;
  color: string;
}

/** Fixed order and colours: a filter never repaints a series. */
export const FLEET_SERIES: FleetSeries[] = [
  { field: 'gridW', label: 'Grid (net)', color: 'var(--series-grid)' },
  { field: 'heatPumpW', label: 'Heat pumps', color: 'var(--series-heat)' },
  { field: 'evW', label: 'EV charging', color: 'var(--series-ev)' },
  { field: 'solarW', label: 'Solar', color: 'var(--series-solar)' },
];

/**
 * Buckets are drawn at their middle. The bucket in progress is left out, because devices that have not
 * reported yet would make the sum dip; the live total takes its place at the right edge.
 */
export function fleetChart(dto: FleetPowerDto, live: PowerNow | null, now: number): ChartData {
  const bucket = BUCKET_MS[dto.resolution];
  const complete = dto.points.filter((point) => toMillis(point.ts) + bucket <= now);
  const times = complete.map((point) => toMillis(point.ts) + bucket / 2);
  if (live) times.push(now);
  return {
    times,
    series: FLEET_SERIES.map(({ field, label, color }) => ({
      key: field,
      label,
      color,
      values: [...complete.map((point) => point[field]), ...(live ? [live[field]] : [])],
    })),
  };
}

export function metricChart(
  dto: SeriesDto,
  latest: { value: number; ts: string } | undefined,
  label: string,
): ChartData {
  const bucket = BUCKET_MS[dto.resolution];
  const points = dto.points.map((point) => ({ ...point, time: toMillis(point.ts) + bucket / 2 }));
  if (latest) {
    const time = toMillis(latest.ts);
    // The middle of the bucket in progress can lie after the newest reading; that reading says more.
    while (points.length > 0 && points[points.length - 1]!.time >= time) points.pop();
    const { value, ts } = latest;
    points.push({ ts, time, avg: value, min: value, max: value, count: 1 });
  }
  return {
    times: points.map((point) => point.time),
    series: [
      {
        key: dto.metric,
        label,
        color: 'var(--accent)',
        values: points.map((point) => point.avg),
        band: { min: points.map((point) => point.min), max: points.map((point) => point.max) },
      },
    ],
  };
}

/** Smallest value range worth showing, so that ordinary noise looks like noise. */
const MIN_SPAN_BY_UNIT: Record<string, number> = { V: 10, Hz: 0.1, '°C': 2, '%': 10, kWh: 1, W: 200 };

export const minSpanFor = (unit: string): number => MIN_SPAN_BY_UNIT[unit] ?? 1;

/** Metrics worth showing first, per device: the one that stands for the device in a list. */
const HEADLINE_METRICS: Metric[] = [
  'active_power_w',
  'pv_power_w',
  'electrical_power_w',
  'charging_power_w',
  'sub_meter_power_w',
  'temperature_c',
  'contact_open',
  'sub_meter_energy_kwh',
  'energy_import_kwh',
];

export function headlineMetric(latest: Partial<Record<Metric, unknown>>): Metric | undefined {
  return HEADLINE_METRICS.find((metric) => latest[metric] !== undefined);
}

import { METRICS } from '@etp/contracts';
import type { AnomalyKind, DeviceType, Metric } from '@etp/contracts';

const LOCALE = 'en-GB';
const formatters = new Map<number, Intl.NumberFormat>();

export function formatNumber(value: number, decimals = 0): string {
  let formatter = formatters.get(decimals);
  if (!formatter) {
    formatter = new Intl.NumberFormat(LOCALE, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      signDisplay: 'negative',
    });
    formatters.set(decimals, formatter);
  }
  return formatter.format(value).replace('-', '\u2212');
}

export function formatPower(watts: number): string {
  const size = Math.abs(watts);
  if (size >= 1e6) return `${formatNumber(watts / 1e6, 2)} MW`;
  // 999.5 would otherwise be shown as "1,000 W".
  if (size >= 999.5) return `${formatNumber(watts / 1000, size < 100_000 ? 2 : 1)} kW`;
  return `${formatNumber(watts)} W`;
}

const DECIMALS: Record<string, number> = { V: 1, Hz: 3, kWh: 1, '°C': 1, '%': 0 };

export const STATE_LABELS: Partial<Record<Metric, [off: string, on: string]>> = {
  vehicle_connected: ['Not connected', 'Connected'],
  contact_open: ['Closed', 'Open'],
};

export function formatMetric(metric: Metric, value: number): string {
  const states = STATE_LABELS[metric];
  if (states) {
    // The average of an on/off value over a minute or an hour is the share of time it was on.
    if (value > 0 && value < 1) return `${states[1]} ${formatNumber(value * 100)}% of the time`;
    return value > 0 ? states[1] : states[0];
  }
  const { unit } = METRICS[metric];
  if (unit === 'W') return formatPower(value);
  return `${formatNumber(value, DECIMALS[unit] ?? 1)} ${unit}`;
}

function decimalsOf(step: number): number {
  for (let decimals = 0; decimals < 4; decimals += 1) {
    const scaled = step * 10 ** decimals;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-6 * scaled) return decimals;
  }
  return 4;
}

/** For on/off metrics the value already says "open" or "connected", so the name is the thing itself. */
export function metricLabel(metric: Metric): string {
  if (metric === 'contact_open') return 'Contact';
  if (metric === 'vehicle_connected') return 'Vehicle';
  return METRICS[metric].label;
}

/** Axis labels: only as many decimals as the distance between two ticks needs. */
export function formatTick(value: number, step: number, unit: string): string {
  const scale = unit === 'W' && (step >= 500 || Math.abs(value) >= 1000) ? 1000 : 1;
  const decimals = decimalsOf(step / scale);
  const suffix = scale === 1000 ? 'kW' : unit;
  return `${formatNumber(value / scale, decimals)}${suffix ? ` ${suffix}` : ''}`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${formatNumber(ms)} ms`;
  if (ms < 60_000) return `${formatNumber(ms / 1000, ms < 10_000 ? 1 : 0)} s`;
  return `${formatNumber(ms / 60_000, 1)} min`;
}

export function formatAgo(ts: string | number, now: number): string {
  const seconds = Math.max(0, Math.round((now - toMillis(ts)) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

const clock = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
const clockSeconds = new Intl.DateTimeFormat(LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const day = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });

export const formatClock = (ts: string | number): string => clock.format(toMillis(ts));
export const formatClockSeconds = (ts: string | number): string => clockSeconds.format(toMillis(ts));
export const formatDay = (ts: string | number): string => day.format(toMillis(ts));
export const formatDateTime = (ts: string | number): string => `${formatDay(ts)}, ${formatClock(ts)}`;

export function toMillis(ts: string | number): number {
  return typeof ts === 'number' ? ts : Date.parse(ts);
}

export const DEVICE_TYPE_LABELS: Record<DeviceType, string> = {
  smart_meter: 'Smart meter',
  sub_meter: 'Sub-meter',
  solar_inverter: 'Solar inverter',
  heat_pump: 'Heat pump',
  ev_charger: 'EV charger',
  environment_sensor: 'Environment sensor',
};

export const ANOMALY_KIND_LABELS: Record<AnomalyKind, string> = {
  spike: 'Spike',
  flatline: 'Flatline',
  low_cop: 'Low heat pump efficiency',
  grid_frequency: 'Grid frequency',
};

export const ANOMALY_KINDS = Object.keys(ANOMALY_KIND_LABELS) as AnomalyKind[];

/** "site-north" reads as "Site north". Ids stay visible wherever they are needed to search a log. */
export function formatSite(siteId: string): string {
  const words = siteId.replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

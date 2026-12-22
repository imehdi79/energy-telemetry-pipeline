import { describe, expect, it } from 'vitest';
import {
  formatAgo,
  formatDuration,
  formatMetric,
  formatPower,
  formatSite,
  formatTick,
} from '../src/lib/format';

describe('formatPower', () => {
  it.each([
    [0, '0 W'],
    [412.4, '412 W'],
    [999.6, '1.00 kW'],
    [2345, '2.35 kW'],
    [-12_340, '−12.34 kW'],
    [234_560, '234.6 kW'],
    [3_200_000, '3.20 MW'],
  ])('shows %s W as "%s"', (watts, expected) => expect(formatPower(watts)).toBe(expected));
});

describe('formatMetric', () => {
  it('always adds the unit', () => {
    expect(formatMetric('voltage_v', 230.44)).toBe('230.4 V');
    expect(formatMetric('frequency_hz', 49.9871)).toBe('49.987 Hz');
    expect(formatMetric('humidity_pct', 48.4)).toBe('48 %');
    expect(formatMetric('energy_import_kwh', 31144.17)).toBe('31,144.2 kWh');
  });

  it('names states, and the share of time when they are averaged', () => {
    expect(formatMetric('contact_open', 1)).toBe('Open');
    expect(formatMetric('contact_open', 0)).toBe('Closed');
    expect(formatMetric('vehicle_connected', 0.25)).toBe('Connected 25% of the time');
  });
});

describe('formatTick', () => {
  it('uses only the decimals that tell two ticks apart', () => {
    expect(formatTick(20_000, 10_000, 'W')).toBe('20 kW');
    expect(formatTick(500, 500, 'W')).toBe('0.5 kW');
    expect(formatTick(200, 100, 'W')).toBe('200 W');
    expect(formatTick(227.5, 2.5, 'V')).toBe('227.5 V');
    expect(formatTick(50.02, 0.02, 'Hz')).toBe('50.02 Hz');
  });
});

describe('times', () => {
  it('formats durations and ages', () => {
    expect(formatDuration(154.3)).toBe('154 ms');
    expect(formatDuration(2400)).toBe('2.4 s');
    expect(formatAgo(0, 2000)).toBe('just now');
    expect(formatAgo(0, 42_000)).toBe('42 s ago');
    expect(formatAgo(0, 3 * 3_600_000)).toBe('3 h ago');
    expect(formatAgo(0, 86_400_000)).toBe('1 day ago');
  });

  it('never shows a negative age when the clocks differ', () => {
    expect(formatAgo(5000, 0)).toBe('just now');
  });
});

it('turns a site id into a name', () => expect(formatSite('site-north_2')).toBe('Site north 2'));

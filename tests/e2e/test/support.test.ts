import type { ReadingEvent } from '@etp/contracts';
import { describe, expect, it } from 'vitest';
import { compareRows, rowsOf } from '../src/support/rows.js';
import { percentile } from '../src/support/statistics.js';

const reading: ReadingEvent = {
  v: 1,
  id: 'a@2026-10-05T10:00:00.000Z',
  siteId: 's',
  deviceId: 'a',
  type: 'environment_sensor',
  source: 'json',
  seq: 1,
  ts: '2026-10-05T10:00:00.000Z',
  receivedAt: '2026-10-05T10:00:00.000Z',
  metrics: { temperature_c: 20, humidity_pct: 50 },
};

describe('compareRows', () => {
  const expected = rowsOf([reading]);

  it('finds nothing in equal sets, whatever the order', () => {
    expect(compareRows(expected, expected.toReversed())).toEqual({
      missing: [],
      unexpected: [],
      wrongValue: [],
      double: [],
    });
  });

  it('names each kind of difference', () => {
    const [temperature] = expected as [(typeof expected)[number]];
    const actual = [
      { ...temperature, value: 21 },
      { ...temperature, value: 21 },
      { ...temperature, deviceId: 'b' },
    ];
    const key = (device: string, metric: string) => `${device} ${metric} 2026-10-05T10:00:00.000Z`;
    expect(compareRows(expected, actual)).toEqual({
      missing: [key('a', 'humidity_pct')],
      unexpected: [key('b', 'temperature_c')],
      wrongValue: [`${key('a', 'temperature_c')}: 21 instead of 20`],
      double: [key('a', 'temperature_c')],
    });
  });
});

it('percentile takes the nearest rank', () => {
  const values = Array.from({ length: 100 }, (_, i) => i + 1);
  expect([0.5, 0.95, 0.99, 1].map((share) => percentile(values, share))).toEqual([50, 95, 99, 100]);
  expect(percentile([7], 0.5)).toBe(7);
  expect(() => percentile([], 0.5)).toThrow(/no values/);
});

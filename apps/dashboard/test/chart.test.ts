import { describe, expect, it } from 'vitest';
import { linePath, segments } from '../src/chart/path';
import { nearestIndex, timeTicks, valueTicks } from '../src/chart/scale';

describe('valueTicks', () => {
  it('encloses the values with round numbers', () => {
    expect(valueTicks({ min: -18, max: 27 }, 5).values).toEqual([-20, -10, 0, 10, 20, 30]);
  });

  it('copes with a constant signal', () => {
    const { values } = valueTicks({ min: 0, max: 0 });
    expect(values[0]).toBeLessThan(0);
    expect(values.at(-1)).toBeGreaterThan(0);
  });
});

it('puts time ticks on full hours', () => {
  const from = new Date(2026, 0, 5, 7, 12).getTime();
  const { values } = timeTicks(from, from + 6 * 3_600_000, 6);
  expect(values.map((time) => new Date(time).getMinutes())).toEqual([0, 0, 0, 0, 0, 0]);
  expect(new Date(values[0]!).getHours()).toBe(8);
});

it('finds the nearest point', () => {
  const times = [0, 10, 20, 100];
  expect([-5, 4, 6, 59, 61, 500].map((target) => nearestIndex(times, target))).toEqual([0, 0, 1, 2, 3, 3]);
  expect(nearestIndex([], 1)).toBe(-1);
});

describe('lines', () => {
  it('break at missing values only when the pause is too long', () => {
    expect(segments([0, 1, 2, 9, 10], [1, null, 1, 1, 1], 3)).toEqual([
      [0, 2],
      [3, 4],
    ]);
  });

  it('keep a single point visible', () => {
    const same = (value: number) => value;
    expect(linePath([[0], [1, 2]], [0, 5, 6], [1, 2, 3], same, same)).toBe('M0 1h0.1M5 2L6 3');
  });
});

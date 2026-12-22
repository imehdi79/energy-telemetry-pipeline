export interface Extent {
  min: number;
  max: number;
}

export interface Ticks {
  values: number[];
  step: number;
}

export function niceStep(span: number, count: number): number {
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const factor = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= raw * 0.999) ?? 10;
  return factor * magnitude;
}

/** Round tick values that enclose the extent, so a line never touches the edge of the plot. */
export function valueTicks({ min, max }: Extent, count = 4): Ticks {
  if (min === max) {
    const margin = Math.abs(min) * 0.05 || 1;
    return valueTicks({ min: min - margin, max: max + margin }, count);
  }
  const step = niceStep(max - min, count);
  const first = Math.floor(min / step + 1e-9);
  const last = Math.ceil(max / step - 1e-9);
  const values: number[] = [];
  for (let i = first; i <= last; i += 1) values.push(i * step);
  return { values, step };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TIME_STEPS = [
  MINUTE,
  2 * MINUTE,
  5 * MINUTE,
  10 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
];

/** Ticks on round local times: every 3 hours means 00:00, 03:00 and so on in the reader's time zone. */
export function timeTicks(from: number, to: number, count: number): Ticks {
  const step = TIME_STEPS.find((candidate) => (to - from) / candidate <= count) ?? 7 * DAY;
  const midnight = new Date(from);
  midnight.setHours(0, 0, 0, 0);
  const origin = midnight.getTime();
  const values: number[] = [];
  for (let time = origin + Math.ceil((from - origin) / step) * step; time <= to; time += step) {
    values.push(time);
  }
  return { values, step };
}

export function linear(domain: Extent, start: number, end: number): (value: number) => number {
  const factor = (end - start) / (domain.max - domain.min || 1);
  return (value) => start + (value - domain.min) * factor;
}

export function extentOf(lists: (readonly (number | null)[])[]): Extent | null {
  let min = Infinity;
  let max = -Infinity;
  for (const list of lists) {
    for (const value of list) {
      if (value === null) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  return min === Infinity ? null : { min, max };
}

/** Index of the time closest to `target` in an ascending list, or -1 for an empty list. */
export function nearestIndex(times: readonly number[], target: number): number {
  let low = 0;
  let high = times.length - 1;
  if (high < 0) return -1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle]! < target) low = middle + 1;
    else high = middle;
  }
  return low > 0 && target - times[low - 1]! <= times[low]! - target ? low - 1 : low;
}

import type { SeriesPoint } from '@etp/contracts';

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** Average, lowest and highest value per bucket: what the continuous aggregates do in the real database. */
export class Rollup {
  private readonly times: number[] = [];
  private readonly sums: number[] = [];
  private readonly mins: number[] = [];
  private readonly maxs: number[] = [];
  private readonly counts: number[] = [];

  constructor(
    private readonly bucketMs: number,
    private readonly capacity: number,
  ) {}

  /** Values have to arrive in time order, which the demo guarantees per device. */
  add(time: number, value: number): void {
    const bucket = Math.floor(time / this.bucketMs) * this.bucketMs;
    const last = this.times.length - 1;
    if (this.times[last] === bucket) {
      this.sums[last]! += value;
      this.counts[last]! += 1;
      this.mins[last] = Math.min(this.mins[last]!, value);
      this.maxs[last] = Math.max(this.maxs[last]!, value);
      return;
    }
    this.times.push(bucket);
    this.sums.push(value);
    this.mins.push(value);
    this.maxs.push(value);
    this.counts.push(1);
    // Trimmed in blocks, because removing from the front of an array moves everything behind it.
    if (this.times.length > this.capacity * 1.1) {
      const excess = this.times.length - this.capacity;
      for (const list of [this.times, this.sums, this.mins, this.maxs, this.counts]) list.splice(0, excess);
    }
  }

  forEach(from: number, to: number, visit: (time: number, average: number, index: number) => void): void {
    for (let index = 0; index < this.times.length; index += 1) {
      const time = this.times[index]!;
      if (time + this.bucketMs > from && time <= to) {
        visit(time, this.sums[index]! / this.counts[index]!, index);
      }
    }
  }

  points(from: number, to: number): SeriesPoint[] {
    const points: SeriesPoint[] = [];
    this.forEach(from, to, (time, avg, index) => {
      points.push({
        ts: new Date(time).toISOString(),
        avg,
        min: this.mins[index]!,
        max: this.maxs[index]!,
        count: this.counts[index]!,
      });
    });
    return points;
  }
}

export class SeriesHistory {
  private readonly minutes = new Rollup(MINUTE_MS, DAY_MS / MINUTE_MS + 60);
  private readonly hours = new Rollup(HOUR_MS, (8 * DAY_MS) / HOUR_MS);

  add(time: number, value: number): void {
    this.minutes.add(time, value);
    this.hours.add(time, value);
  }

  at(resolution: '1m' | '1h'): Rollup {
    return resolution === '1m' ? this.minutes : this.hours;
  }
}

import type { ReadingEvent } from '@etp/contracts';

export interface Row {
  deviceId: string;
  metric: string;
  timeMs: number;
  value: number;
}

export interface RowComparison {
  missing: string[];
  unexpected: string[];
  wrongValue: string[];
  /** The same key more than once. */
  double: string[];
}

const keyOf = ({ deviceId, metric, timeMs }: Row) =>
  `${deviceId} ${metric} ${new Date(timeMs).toISOString()}`;

export function rowsOf(readings: readonly ReadingEvent[]): Row[] {
  return readings.flatMap(({ deviceId, ts, metrics }) =>
    Object.entries(metrics).map(([metric, value]) => ({ deviceId, metric, timeMs: Date.parse(ts), value })),
  );
}

export function compareRows(expected: readonly Row[], actual: readonly Row[]): RowComparison {
  const open = new Map(expected.map((row) => [keyOf(row), row.value]));
  const seen = new Set<string>();
  const result: RowComparison = { missing: [], unexpected: [], wrongValue: [], double: [] };
  for (const row of actual) {
    const key = keyOf(row);
    const value = open.get(key);
    if (seen.has(key)) result.double.push(key);
    else if (value === undefined) result.unexpected.push(key);
    else if (value !== row.value) result.wrongValue.push(`${key}: ${row.value} instead of ${value}`);
    seen.add(key);
    open.delete(key);
  }
  result.missing = [...open.keys()];
  return result;
}

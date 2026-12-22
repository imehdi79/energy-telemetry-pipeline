const HOUR = 3_600_000;

export const RANGES = {
  '1h': { label: '1 h', name: 'last hour', spanMs: HOUR },
  '6h': { label: '6 h', name: 'last 6 hours', spanMs: 6 * HOUR },
  '24h': { label: '24 h', name: 'last 24 hours', spanMs: 24 * HOUR },
  '7d': { label: '7 days', name: 'last 7 days', spanMs: 7 * 24 * HOUR },
} as const;

export type RangeKey = keyof typeof RANGES;

export function parseRange<T extends RangeKey>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.find((key) => key === value) ?? fallback;
}

export const rangeOptions = <T extends RangeKey>(keys: readonly T[]) =>
  keys.map((value) => ({ value, label: RANGES[value].label }));

/** Bucket width of a resolution. Raw readings have none. */
export const BUCKET_MS = { raw: 0, '1m': 60_000, '1h': HOUR } as const;

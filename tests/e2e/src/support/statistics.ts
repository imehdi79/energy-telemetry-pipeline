/** Nearest rank: always a value that was really measured. */
export function percentile(sorted: readonly number[], share: number): number {
  if (sorted.length === 0) throw new RangeError('no values');
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)]!;
}

export interface PartitionPosition {
  partition: number;
  /** The next message the group will read. */
  position: number;
  /** One past the last message in the partition. */
  end: number;
}

/**
 * Where a group stands in each partition. Without a commit (a negative or empty offset), or when
 * retention has overtaken the commit, it stands at the oldest message that is left.
 */
export function partitionPositions(
  watermarks: readonly { partition: number; low: number; high: number }[],
  committed: readonly { partition: number; offset?: number | null }[],
): PartitionPosition[] {
  const offsets = new Map(committed.map(({ partition, offset }) => [partition, offset ?? -1]));
  return watermarks.map(({ partition, low, high }) => ({
    partition,
    position: Math.max(offsets.get(partition) ?? -1, low),
    end: high,
  }));
}

export function lagOf({ position, end }: PartitionPosition): number {
  return Math.max(0, end - position);
}

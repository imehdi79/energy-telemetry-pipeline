export interface PartitionPosition {
  partition: number;
  /** The next message the group will read. */
  position: number;
  /** One past the last message in the partition. */
  end: number;
}

/**
 * Where a group stands in each partition. Without a commit (reported as a negative offset), or when
 * retention has overtaken the commit, it stands at the oldest message that is left.
 */
export function partitionPositions(
  watermarks: readonly { partition: number; low: string; high: string }[],
  committed: readonly { partition: number; offset: string }[],
): PartitionPosition[] {
  const offsets = new Map(committed.map(({ partition, offset }) => [partition, Number(offset)]));
  return watermarks.map(({ partition, low, high }) => ({
    partition,
    position: Math.max(offsets.get(partition) ?? -1, Number(low)),
    end: Number(high),
  }));
}

export function lagOf({ position, end }: PartitionPosition): number {
  return Math.max(0, end - position);
}

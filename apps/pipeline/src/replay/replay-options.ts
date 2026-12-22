import { parseArgs } from 'node:util';
import { DLQ_REASONS } from '@etp/contracts';
import type { DlqReason } from '@etp/contracts';
import { UsageError } from '../cli/usage-error.js';

export interface ReplayOptions {
  /** Only report what would happen. */
  dryRun: boolean;
  /** Look at dead letters with this reason only. */
  reason: DlqReason | undefined;
  /** Start at the oldest dead letter instead of where the last replay ended. */
  fromBeginning: boolean;
}

export const REPLAY_USAGE = `replay-dlq [--dry-run] [--reason=<reason>] [--from-beginning]
  reasons: ${DLQ_REASONS.join(', ')}`;

export function parseReplayOptions(args: readonly string[]): ReplayOptions {
  const { values } = parse(args);
  if (values.reason !== undefined && !isReason(values.reason)) {
    throw new UsageError(`Unknown reason "${values.reason}".\n${REPLAY_USAGE}`);
  }
  return {
    dryRun: values['dry-run'],
    reason: values.reason,
    fromBeginning: values['from-beginning'],
  };
}

function parse(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      options: {
        'dry-run': { type: 'boolean', default: false },
        reason: { type: 'string' },
        'from-beginning': { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    throw new UsageError(`${(error as Error).message}\n${REPLAY_USAGE}`);
  }
}

function isReason(value: string): value is DlqReason {
  return (DLQ_REASONS as readonly string[]).includes(value);
}

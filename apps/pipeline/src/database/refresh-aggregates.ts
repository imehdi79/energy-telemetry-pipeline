import pg from 'pg';
import type { Logger } from '../common/logger.js';
import { retry } from '../common/retry.js';

const HOUR_MS = 60 * 60 * 1_000;
const VIEWS = ['readings_1m', 'readings_1h'] as const;
/** The policies refresh the same views and only one refresh of an overlapping range runs at a time. */
const CONCURRENT_REFRESH_RETRY = { initialMs: 500, maxMs: 5_000, budgetMs: 120_000 };

export interface HourRange {
  from: Date;
  to: Date;
}

/** The full hours that contain the given times, with neighbouring hours joined. */
export function hourRanges(times: readonly number[]): HourRange[] {
  const hours = [...new Set(times.map((time) => Math.floor(time / HOUR_MS)))].sort((a, b) => a - b);
  const ranges: { first: number; end: number }[] = [];
  for (const hour of hours) {
    const previous = ranges.at(-1);
    if (previous?.end === hour) previous.end = hour + 1;
    else ranges.push({ first: hour, end: hour + 1 });
  }
  return ranges.map(({ first, end }) => ({ from: new Date(first * HOUR_MS), to: new Date(end * HOUR_MS) }));
}

/**
 * Recomputes both aggregates for these ranges. It has a connection of its own because a refresh may take
 * longer than the statement timeout of the pool, and cannot run inside a transaction.
 */
export async function refreshAggregates(
  connectionString: string,
  ranges: readonly HourRange[],
  logger: Logger,
): Promise<void> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    for (const { from, to } of ranges) {
      for (const view of VIEWS) {
        await retry(
          () =>
            client.query(`CALL refresh_continuous_aggregate('${view}', $1::timestamptz, $2::timestamptz)`, [
              from,
              to,
            ]),
          {
            ...CONCURRENT_REFRESH_RETRY,
            signal: new AbortController().signal,
            onRetry: (error, attempt) =>
              logger.warn({ error, view, attempt }, 'refresh failed, trying again'),
          },
        );
        logger.info({ view, from, to }, 'aggregate refreshed');
      }
    }
  } finally {
    await client.end();
  }
}

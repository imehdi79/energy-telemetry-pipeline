import type { BurstPlan } from '@etp/simulator';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Database } from './support/database.js';
import { rowsOf } from './support/rows.js';

const POLL_MS = 20;
/** Nothing new for this long means that values are lost, not late. */
const GIVE_UP_MS = 30_000;

/**
 * Watches the database during a live run. For each value: the moment a separate connection could first read
 * it, minus its device timestamp. Polling makes this an upper bound; the error is one polling interval plus
 * one query.
 */
export async function observeLatencies(database: Database, plan: BurstPlan): Promise<number[]> {
  const open = new Map<number, number>();
  for (const { timeMs } of rowsOf(plan.readings)) open.set(timeMs, (open.get(timeMs) ?? 0) + 1);
  const expected = new Map(open);
  const times = [...open.keys()].sort((a, b) => a - b);
  const latencies: number[] = [];
  let lastProgress = Math.max(Date.now(), times[0]!);
  let oldest = 0;

  while (oldest < times.length) {
    // Only timestamps that are still incomplete are read again, which keeps the query small.
    const counts = await database.countByTime(plan.manifest, times[oldest]!);
    const now = Date.now();
    for (const [timeMs, count] of counts) {
      const fresh = open.get(timeMs)! - (expected.get(timeMs)! - count);
      if (fresh <= 0) continue;
      for (let i = 0; i < fresh; i++) latencies.push(now - timeMs);
      open.set(timeMs, open.get(timeMs)! - fresh);
      lastProgress = now;
    }
    while (oldest < times.length && open.get(times[oldest]!) === 0) oldest++;
    if (now - lastProgress > GIVE_UP_MS) {
      const missing = [...open.values()].reduce((sum, count) => sum + count, 0);
      throw new Error(`${missing} values did not arrive`);
    }
    await sleep(POLL_MS);
  }
  return latencies.sort((a, b) => a - b);
}

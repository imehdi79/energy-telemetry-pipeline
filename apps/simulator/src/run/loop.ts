import { setTimeout as sleep } from 'node:timers/promises';
import type { Fleet } from '@etp/devices';
import type { Publisher } from '../mqtt/publisher.js';
import type { createTraffic, MessageKind, Outgoing } from './traffic.js';

export interface LoopOptions {
  fleet: Fleet;
  traffic: ReturnType<typeof createTraffic>;
  publisher: Publisher;
  intervalMs: number;
  signal: AbortSignal;
  onPublished: (kind: MessageKind) => void;
}

/** Reads all devices every `intervalMs` until the signal aborts, then sends what was held back. */
export async function runLoop({
  fleet,
  traffic,
  publisher,
  intervalMs,
  signal,
  onPublished,
}: LoopOptions): Promise<void> {
  const publish = async (outgoing: readonly Outgoing[]) => {
    for (const { topic, payload, kind } of outgoing) {
      await publisher.send(topic, payload, () => onPublished(kind));
    }
  };

  let next = Date.now();
  while (!signal.aborted) {
    const now = new Date();
    await publish(traffic.next(fleet.tick(now), now.getTime()));
    // After a pause (broker away, laptop asleep) carry on from now instead of rushing through the gap.
    next = Math.max(next + intervalMs, Date.now());
    await sleep(next - Date.now(), undefined, { signal }).catch(() => undefined);
  }
  await publish(traffic.flush());
}

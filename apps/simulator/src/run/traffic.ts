import { createRandom, seedFrom } from '@etp/devices';
import type { FleetMessage } from '@etp/devices';
import { corrupt, toPublication } from '../faults.js';
import type { Publication } from '../faults.js';

export const MESSAGE_KINDS = ['normal', 'duplicate', 'late', 'malformed'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export interface TrafficOptions {
  seed: number;
  /** Shares of all messages, 0 to 1. */
  duplicates: number;
  late: number;
  malformed: number;
}

export interface Outgoing extends Publication {
  kind: MessageKind;
}

/** Late messages were held back this long, as after a lost connection. */
const DELAY_MS = { min: 10_000, max: 120_000 };

/**
 * Turns the readings of a tick into what a real network makes of them: some arrive twice, some late, some
 * damaged. A damaged or late message takes the place of the good one.
 */
export function createTraffic({ seed, duplicates, late, malformed }: TrafficOptions) {
  const random = createRandom(seedFrom(seed, 'traffic'));
  let held: Array<{ publication: Publication; dueMs: number }> = [];
  let damaged = 0;

  function route(message: FleetMessage, nowMs: number): Outgoing[] {
    const dice = random();
    if (dice < malformed) {
      const { topic, payload } = corrupt(message, damaged++);
      return [{ topic, payload, kind: 'malformed' }];
    }
    const publication = toPublication(message);
    if (dice < malformed + late) {
      const delay = DELAY_MS.min + random() * (DELAY_MS.max - DELAY_MS.min);
      held.push({ publication, dueMs: nowMs + delay });
      return [];
    }
    const normal: Outgoing = { ...publication, kind: 'normal' };
    return dice < malformed + late + duplicates ? [normal, { ...publication, kind: 'duplicate' }] : [normal];
  }

  return {
    next(messages: readonly FleetMessage[], nowMs: number): Outgoing[] {
      const due = held.filter((item) => item.dueMs <= nowMs);
      held = held.filter((item) => item.dueMs > nowMs);
      return [
        ...due.map(({ publication }): Outgoing => ({ ...publication, kind: 'late' })),
        ...messages.flatMap((message) => route(message, nowMs)),
      ];
    },
    /** What is still held back, for a clean shutdown. */
    flush(): Outgoing[] {
      const rest = held.map(({ publication }): Outgoing => ({ ...publication, kind: 'late' }));
      held = [];
      return rest;
    },
  };
}

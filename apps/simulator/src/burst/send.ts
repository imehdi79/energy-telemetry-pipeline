import { setTimeout as sleep } from 'node:timers/promises';
import type { Publisher } from '../mqtt/publisher.js';
import type { PlannedMessage } from './plan.js';

export interface SendOptions {
  /** Messages per second; 0 sends as fast as the broker acknowledges. */
  rate?: number;
  /** Sends each message at its device time instead, as a live fleet would. */
  live?: boolean;
  onAcknowledged?: (message: PlannedMessage) => void;
}

export interface SendResult {
  startedAt: string;
  finishedAt: string;
  seconds: number;
}

/** Resolves when the broker has acknowledged every message. */
export async function sendBurst(
  publisher: Publisher,
  messages: readonly PlannedMessage[],
  { rate = 0, live = false, onAcknowledged }: SendOptions = {},
): Promise<SendResult> {
  const startMs = Date.now();
  const dueAt = (message: PlannedMessage, index: number) => {
    if (live) return message.dueMs;
    return rate > 0 ? startMs + (index / rate) * 1000 : startMs;
  };
  for (const [index, message] of messages.entries()) {
    // Computed from the start each time, so a late timer is caught up instead of lowering the rate.
    const waitMs = dueAt(message, index) - Date.now();
    if (waitMs > 0) await sleep(waitMs);
    await publisher.send(message.topic, message.payload, () => onAcknowledged?.(message));
  }
  await publisher.drain();
  const endMs = Date.now();
  return {
    startedAt: new Date(startMs).toISOString(),
    finishedAt: new Date(endMs).toISOString(),
    seconds: (endMs - startMs) / 1000,
  };
}

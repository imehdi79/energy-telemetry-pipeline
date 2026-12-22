import { setTimeout as sleep } from 'node:timers/promises';

export interface BackoffOptions {
  initialMs: number;
  maxMs: number;
}

export interface RetryOptions extends BackoffOptions {
  /**
   * Ends the waiting early, for a shutdown or a lost connection. The first attempt is made in any case, so
   * work that has begun can still be finished during a shutdown.
   */
  signal: AbortSignal;
  /** Gives up once this much time has passed. Unlimited by default. */
  budgetMs?: number;
  onRetry: (error: unknown, attempt: number, delayMs: number) => void;
}

/** Thrown when the budget is used up or the signal fired. `cause` is the last error of the operation. */
export class RetryAbandonedError extends Error {
  override readonly name = 'RetryAbandonedError';
}

/** Exponential up to `maxMs`, with the upper half random so that instances do not retry in step. */
export function backoffDelay(attempt: number, { initialMs, maxMs }: BackoffOptions, random = Math.random()) {
  const ceiling = Math.min(maxMs, initialMs * 2 ** Math.min(attempt - 1, 30));
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
}

export async function retry<T>(operation: () => Promise<T>, options: RetryOptions): Promise<T> {
  const deadline = performance.now() + (options.budgetMs ?? Infinity);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const delayMs = backoffDelay(attempt, options);
      if (options.signal.aborted || performance.now() + delayMs > deadline) {
        throw new RetryAbandonedError('gave up retrying', { cause: error });
      }
      options.onRetry(error, attempt, delayMs);
      await sleep(delayMs, undefined, { signal: options.signal }).catch(() => undefined);
      if (options.signal.aborted) throw new RetryAbandonedError('stopped while waiting', { cause: error });
    }
  }
}

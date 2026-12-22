import { errorMessage } from '../common/errors.js';

const CHECK_TIMEOUT_MS = 4_000;

export type HealthCheck = () => Promise<void> | void;

export interface HealthReport {
  status: 'ready' | 'unavailable';
  checks: Record<string, string>;
}

/** Every service adds the dependencies it cannot work without. */
export class HealthRegistry {
  private readonly checks = new Map<string, HealthCheck>();
  private shuttingDown = false;

  add(name: string, check: HealthCheck): void {
    this.checks.set(name, check);
  }

  beginShutdown(): void {
    this.shuttingDown = true;
  }

  async report(): Promise<HealthReport> {
    const results = await Promise.all(
      [...this.checks].map(async ([name, check]) => [name, await outcome(check)] as const),
    );
    const checks = Object.fromEntries(
      this.shuttingDown ? [...results, ['process', 'shutting down']] : results,
    );
    const ready = Object.values(checks).every((result) => result === 'ok');
    return { status: ready ? 'ready' : 'unavailable', checks };
  }
}

async function outcome(check: HealthCheck): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
    return 'ok';
  } catch (error) {
    return errorMessage(error);
  } finally {
    clearTimeout(timer);
  }
}

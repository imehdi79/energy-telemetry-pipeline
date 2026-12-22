import { errorMessage } from '../common/errors.js';
import type { Logger } from '../common/logger.js';

const REQUIRED_TIMEOUT_MS = 4_000;
/** An optional dependency that is away must not slow the answer down until the probe itself times out. */
const OPTIONAL_TIMEOUT_MS = 500;

export type HealthCheck = () => Promise<void> | void;

export interface HealthReport {
  /** `degraded`: some functions are missing, but the service should go on receiving requests. */
  status: 'ready' | 'degraded' | 'unavailable';
  checks: Record<string, string>;
}

interface Registration {
  check: HealthCheck;
  required: boolean;
  /** The last finished result. Undefined until the first one. */
  last: string | undefined;
}

/** Every service adds the dependencies it uses. Only the required ones decide whether it is ready. */
export class HealthRegistry {
  private readonly checks = new Map<string, Registration>();
  private shuttingDown = false;

  constructor(private readonly logger: Logger) {}

  add(name: string, check: HealthCheck, { required = true } = {}): void {
    this.checks.set(name, { check, required, last: undefined });
  }

  beginShutdown(): void {
    this.shuttingDown = true;
  }

  async report(): Promise<HealthReport> {
    const results = await Promise.all(
      [...this.checks].map(async ([name, registration]) => ({
        name,
        required: registration.required,
        result: await this.examine(name, registration),
      })),
    );
    if (this.shuttingDown) results.push({ name: 'process', required: true, result: 'shutting down' });

    const failed = results.filter(({ result }) => result !== 'ok');
    const checks = Object.fromEntries(results.map(({ name, result }) => [name, result]));
    if (failed.length === 0) return { status: 'ready', checks };
    return { status: failed.some(({ required }) => required) ? 'unavailable' : 'degraded', checks };
  }

  private examine(name: string, registration: Registration): Promise<string> {
    const finished = Promise.resolve()
      .then(registration.check)
      .then(() => 'ok', errorMessage)
      .then((result) => {
        this.logChange(name, registration.last ?? 'ok', result);
        registration.last = result;
        return result;
      });
    return within(finished, registration.required ? REQUIRED_TIMEOUT_MS : OPTIONAL_TIMEOUT_MS);
  }

  private logChange(name: string, before: string, now: string): void {
    if (before === 'ok' && now !== 'ok')
      this.logger.warn({ dependency: name, reason: now }, 'dependency lost');
    if (before !== 'ok' && now === 'ok') this.logger.info({ dependency: name }, 'dependency is back');
  }
}

async function within(result: Promise<string>, timeoutMs: number): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(`no answer within ${timeoutMs} ms`), timeoutMs);
  });
  try {
    return await Promise.race([result, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

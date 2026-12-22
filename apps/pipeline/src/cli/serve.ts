import type { DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestLogger } from '../common/logger.js';
import type { Logger } from '../common/logger.js';
import { HealthRegistry } from '../operations/health-registry.js';

/** Shorter than the 30 seconds that Kubernetes waits before it kills a process. */
const SHUTDOWN_TIMEOUT_MS = 25_000;

export interface Role {
  module: DynamicModule;
  port: number;
  logger: Logger;
  configure?: (app: NestExpressApplication) => void;
}

/** Runs a role with its HTTP port until SIGTERM or SIGINT. */
export async function serve({ module, port, logger, configure }: Role): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(module, {
    logger: new NestLogger(logger),
    abortOnError: false,
  });
  app.disable('x-powered-by');
  configure?.(app);
  await app.listen(port, '0.0.0.0');
  logger.info({ port }, 'listening');

  const signal = await terminationSignal();
  logger.info({ signal }, 'shutting down');
  app.get(HealthRegistry).beginShutdown();
  // What is lost by leaving now is only work that was never acknowledged or committed.
  setTimeout(() => {
    logger.error('shutdown took too long, leaving');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  await app.close();
  logger.info('stopped');
}

function terminationSignal(): Promise<NodeJS.Signals> {
  return new Promise((resolve) => {
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => resolve(signal));
  });
}

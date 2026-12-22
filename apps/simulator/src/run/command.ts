import { randomUUID } from 'node:crypto';
import { createFleet, sitesNamed } from '@etp/devices';
import type { Logger } from 'pino';
import { collectDefaultMetrics, Counter, Registry } from 'prom-client';
import { connectPublisher } from '../mqtt/publisher.js';
import type { Publisher } from '../mqtt/publisher.js';
import { readMqttSettings, readRunOptions } from '../options.js';
import type { Env } from '../options.js';
import { startHttp } from './http.js';
import { runLoop } from './loop.js';
import { createTraffic, MESSAGE_KINDS } from './traffic.js';

function createMetrics() {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const published = new Counter({
    name: 'simulator_messages_published_total',
    help: 'Messages acknowledged by the MQTT broker.',
    labelNames: ['kind'] as const,
    registers: [registry],
  });
  for (const kind of MESSAGE_KINDS) published.inc({ kind }, 0);
  return { registry, published };
}

export async function runCommand(args: string[], env: Env, log: Logger, signal: AbortSignal): Promise<void> {
  const options = readRunOptions(args, env);
  const { registry, published } = createMetrics();
  let publisher: Publisher | undefined;
  // Before the broker is there, so that "alive but not ready" can be seen from outside.
  const http = await startHttp({
    port: options.httpPort,
    registry,
    isReady: () => publisher?.connected ?? false,
  });
  try {
    publisher = await connectPublisher({
      ...readMqttSettings(env),
      clientId: `simulator-${randomUUID().slice(0, 8)}`,
      signal,
      onConnectionChange: (connected) => log.info({ connected }, 'mqtt connection'),
      onError: (error) => log.warn({ err: error }, 'mqtt error'),
    });
    const fleet = createFleet({
      seed: options.seed,
      sites: sitesNamed(options.sites),
      devicesPerSite: options.devices,
      ...(options.anomalies > 0 && { anomalies: { perHour: options.anomalies } }),
    });
    log.info({ ...options, totalDevices: fleet.devices.length }, 'simulator started');
    const stop =
      options.duration > 0 ? AbortSignal.any([signal, AbortSignal.timeout(options.duration * 1000)]) : signal;
    await runLoop({
      fleet,
      traffic: createTraffic(options),
      publisher,
      intervalMs: options.intervalMs / options.rate,
      signal: stop,
      onPublished: (kind) => published.inc({ kind }),
    });
  } finally {
    await publisher?.close();
    http.close();
    http.closeAllConnections();
    log.info('simulator stopped');
  }
}

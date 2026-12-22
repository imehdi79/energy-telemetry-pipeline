import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Logger } from 'pino';
import { connectPublisher } from '../mqtt/publisher.js';
import { readBurstOptions, readMqttSettings } from '../options.js';
import type { Env } from '../options.js';
import { planBurst } from './plan.js';
import { sendBurst } from './send.js';

export async function burstCommand(
  args: string[],
  env: Env,
  log: Logger,
  signal: AbortSignal,
): Promise<void> {
  const options = readBurstOptions(args, env);
  const runId = options.runId ?? randomUUID().slice(0, 8);
  const toMs = Date.now();
  const { manifest, messages } = planBurst({
    runId,
    messages: options.messages,
    duplicates: options.duplicates,
    malformed: options.malformed,
    sites: options.sites,
    devicesPerSite: options.devices,
    seed: options.seed,
    fromMs: toMs - options.spreadMinutes * 60_000,
    toMs,
  });
  const publisher = await connectPublisher({
    ...readMqttSettings(env),
    clientId: `burst-${runId}`,
    signal,
    onError: (error) => log.warn({ err: error }, 'mqtt error'),
  });
  try {
    const sent = await sendBurst(publisher, messages, { rate: options.rate });
    log.info({ runId, ...sent, published: manifest.published, rows: manifest.expectedRows }, 'burst sent');
    if (options.manifest) {
      const path = resolve(options.manifest);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, `${JSON.stringify({ ...manifest, sent }, undefined, 2)}\n`);
      log.info({ path }, 'manifest written');
    }
  } finally {
    await publisher.close();
  }
}

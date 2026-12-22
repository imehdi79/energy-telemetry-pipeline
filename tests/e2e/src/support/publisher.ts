import { connectPublisher } from '@etp/simulator';
import type { Publisher } from '@etp/simulator';
import { settings } from './settings.js';

export async function withPublisher<T>(name: string, use: (publisher: Publisher) => Promise<T>): Promise<T> {
  const publisher = await connectPublisher({
    url: settings.mqttUrl,
    username: settings.mqttUsername,
    password: settings.mqttPassword,
    clientId: `e2e-${name}`,
    signal: AbortSignal.timeout(15_000),
  });
  try {
    return await use(publisher);
  } finally {
    await publisher.close();
  }
}

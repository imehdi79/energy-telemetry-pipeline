import { connect } from 'mqtt';
import type { MqttClient } from 'mqtt';

export interface PublisherOptions {
  url: string;
  clientId: string;
  username?: string | undefined;
  password?: string | undefined;
  /** Messages sent but not yet acknowledged. */
  maxInFlight?: number;
  onConnectionChange?: (connected: boolean) => void;
  /** Connection errors; MQTT.js goes on trying by itself. */
  onError?: (error: Error) => void;
  /** Gives up waiting for the first connection. */
  signal?: AbortSignal;
}

export interface Publisher {
  readonly connected: boolean;
  /** Resolves once the message is handed over, which waits while too many are unacknowledged. */
  send(topic: string, payload: string, onAcknowledged?: () => void): Promise<void>;
  /** Resolves once the broker has acknowledged everything; rejects if it refused a message. */
  drain(): Promise<void>;
  close(): Promise<void>;
}

const CLOSE_TIMEOUT_MS = 5_000;

async function firstConnection(client: MqttClient, signal: AbortSignal | undefined): Promise<void> {
  try {
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(new Error('stopped before the MQTT broker could be reached'));
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, { once: true });
      client.once('connect', () => {
        signal?.removeEventListener('abort', abort);
        resolve();
      });
    });
  } catch (error) {
    client.end(true);
    throw error;
  }
}

/**
 * QoS 1 with a bounded number of open acknowledgements, so a slow broker slows the sender down instead of
 * filling its memory. MQTT.js keeps unacknowledged messages and sends them again after a reconnect.
 */
export async function connectPublisher({
  url,
  clientId,
  username,
  password,
  maxInFlight = 500,
  onConnectionChange,
  onError,
  signal,
}: PublisherOptions): Promise<Publisher> {
  const client = connect(url, {
    clientId,
    ...(username !== undefined && { username }),
    ...(password !== undefined && { password }),
    reconnectPeriod: 1_000,
  });
  let connected = false;
  const setConnected = (value: boolean) => {
    if (value !== connected) onConnectionChange?.(value);
    connected = value;
  };
  client.on('connect', () => setConnected(true));
  client.on('close', () => setConnected(false));
  client.on('error', (error) => onError?.(error));
  await firstConnection(client, signal);

  let inFlight = 0;
  let failure: Error | undefined;
  let waiting: Array<() => void> = [];

  function settled(): void {
    inFlight--;
    const wake = waiting;
    waiting = [];
    for (const resume of wake) resume();
  }

  async function until(condition: () => boolean): Promise<void> {
    while (!condition()) await new Promise<void>((resolve) => waiting.push(resolve));
  }

  return {
    get connected() {
      return client.connected;
    },
    async send(topic, payload, onAcknowledged) {
      await until(() => inFlight < maxInFlight);
      inFlight++;
      client.publish(topic, payload, { qos: 1 }, (error) => {
        if (error) failure ??= error;
        else onAcknowledged?.();
        settled();
      });
    },
    async drain() {
      await until(() => inFlight === 0);
      const error = failure;
      failure = undefined;
      if (error) throw error;
    },
    async close() {
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, CLOSE_TIMEOUT_MS).unref());
      await Promise.race([until(() => inFlight === 0), timeout]);
      // By now either nothing is open or the broker is gone, so there is no point in waiting for it.
      await client.endAsync(!client.connected);
    },
  };
}

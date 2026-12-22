import { DLQ_REASONS } from '@etp/contracts';
import { Counter, Gauge, Histogram } from 'prom-client';
import type { Registry } from 'prom-client';

export function createIngestMetrics(registry: Registry, connectedClients: () => number) {
  const registers = [registry];
  const messages = new Counter({
    name: 'ingest_messages_total',
    help: 'MQTT messages by channel and validation result',
    labelNames: ['channel', 'result'] as const,
    registers,
  });
  const deadLetters = new Counter({
    name: 'ingest_dead_letters_total',
    help: 'Messages sent to the dead-letter topic',
    labelNames: ['reason'] as const,
    registers,
  });
  // Starting at zero lets a rate() see the very first dead letter.
  for (const reason of DLQ_REASONS) deadLetters.inc({ reason }, 0);
  const publishDuration = new Histogram({
    name: 'ingest_publish_duration_seconds',
    help: 'Time until Kafka has confirmed a message, retries included',
    buckets: [0.002, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 5, 30],
    registers,
  });
  new Gauge({
    name: 'ingest_mqtt_connected',
    help: 'MQTT connections that are up and subscribed',
    registers,
    collect() {
      this.set(connectedClients());
    },
  });
  return { messages, deadLetters, publishDuration };
}

export type IngestMetrics = ReturnType<typeof createIngestMetrics>;

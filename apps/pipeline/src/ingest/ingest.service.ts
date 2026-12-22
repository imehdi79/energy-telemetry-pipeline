import { Inject, Injectable } from '@nestjs/common';
import type { OnApplicationBootstrap, OnApplicationShutdown, OnModuleDestroy } from '@nestjs/common';
import { Registry } from 'prom-client';
import type { IngestConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';
import { retry, RetryAbandonedError } from '../common/retry.js';
import { EventPublisher } from '../kafka/event-publisher.js';
import type { OutgoingEvent } from '../kafka/event-publisher.js';
import { KafkaMonitor } from '../kafka/kafka-monitor.js';
import { HealthRegistry } from '../operations/health-registry.js';
import { CONFIG, LOGGER } from '../operations/tokens.js';
import { createIngestMetrics } from './ingest-metrics.js';
import type { IngestMetrics } from './ingest-metrics.js';
import { MqttConnection } from './mqtt-connection.js';
import { validateMessage } from './validate-message.js';

const BACKOFF = { initialMs: 200, maxMs: 10_000 };
/** On shutdown, how long messages in flight may go on trying to reach Kafka. */
const DRAIN_TIMEOUT_MS = 8_000;

@Injectable()
export class IngestService implements OnApplicationBootstrap, OnModuleDestroy, OnApplicationShutdown {
  private readonly metrics: IngestMetrics;
  private readonly stopped = new AbortController();
  private connections: MqttConnection[] = [];
  /** Messages that Kafka has refused at least once and that are still waiting. */
  private waitingForKafka = 0;

  constructor(
    @Inject(CONFIG) private readonly config: IngestConfig,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(EventPublisher) private readonly publisher: EventPublisher,
    @Inject(KafkaMonitor) private readonly monitor: KafkaMonitor,
    @Inject(Registry) registry: Registry,
    @Inject(HealthRegistry) health: HealthRegistry,
  ) {
    this.metrics = createIngestMetrics(registry, () => this.readyConnections());
    health.add('kafka', () => this.checkKafka());
    health.add('mqtt', () => this.checkMqtt());
  }

  onApplicationBootstrap(): void {
    // Not awaited: the health endpoint has to answer while the brokers are still starting.
    void this.start();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped.abort();
    await Promise.all(this.connections.map((connection) => connection.stop(DRAIN_TIMEOUT_MS)));
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.publisher.disconnect(), this.monitor.disconnect()]);
  }

  private async start(): Promise<void> {
    try {
      await retry(() => this.publisher.connect(), {
        ...BACKOFF,
        signal: this.stopped.signal,
        onRetry: (error, attempt) => this.logger.warn({ error, attempt }, 'Kafka is not reachable yet'),
      });
    } catch (error) {
      if (error instanceof RetryAbandonedError) return;
      throw error;
    }
    if (this.stopped.signal.aborted) return;
    this.connections = Array.from(
      { length: this.config.MQTT_CONNECTIONS },
      (_, index) =>
        new MqttConnection(
          this.config,
          `${this.config.MQTT_CLIENT_ID}-${index}`,
          (topic, payload, signal) => this.handle(topic, payload, signal),
          this.logger,
        ),
    );
    this.logger.info({ connections: this.connections.length }, 'ingest started');
  }

  private async handle(topic: string, payload: Buffer, signal: AbortSignal): Promise<void> {
    const result = validateMessage(topic, payload, new Date());
    const outgoing: OutgoingEvent = result.ok
      ? { topic: 'readings', event: result.event }
      : { topic: 'deadLetter', event: result.deadLetter };

    const stopTimer = this.metrics.publishDuration.startTimer();
    await this.publish(outgoing, signal);
    stopTimer();

    this.metrics.messages.inc({ channel: channelOf(topic), result: result.ok ? 'accepted' : 'rejected' });
    if (!result.ok) {
      this.metrics.deadLetters.inc({ reason: result.reason });
      this.logger.debug({ topic, reason: result.reason, detail: result.deadLetter.detail }, 'dead letter');
    }
  }

  /** Never drops the message: without an acknowledgement the broker holds on to it as well. */
  private async publish(outgoing: OutgoingEvent, signal: AbortSignal): Promise<void> {
    let waiting = false;
    try {
      await retry(() => this.publisher.publish([outgoing]), {
        ...BACKOFF,
        signal,
        onRetry: (error, attempt, delayMs) => {
          if (!waiting) this.waitingForKafka += 1;
          waiting = true;
          this.logger.warn({ error, attempt, delayMs }, 'Kafka did not confirm a message, trying again');
        },
      });
    } finally {
      if (waiting) this.waitingForKafka -= 1;
    }
  }

  private readyConnections(): number {
    return this.connections.filter((connection) => connection.isReady).length;
  }

  private async checkKafka(): Promise<void> {
    if (this.waitingForKafka > 0) throw new Error(`${this.waitingForKafka} messages wait for Kafka`);
    await this.monitor.check();
  }

  private checkMqtt(): void {
    const ready = this.readyConnections();
    if (ready < this.config.MQTT_CONNECTIONS) {
      throw new Error(`${ready} of ${this.config.MQTT_CONNECTIONS} connections are up`);
    }
  }
}

/** The subscriptions end in the channel, so it is known even when the rest of the topic is unusable. */
function channelOf(topic: string): string {
  return topic.slice(topic.lastIndexOf('/') + 1);
}

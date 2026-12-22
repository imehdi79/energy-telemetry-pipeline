import type { KafkaJS } from '@confluentinc/kafka-javascript';
import type { AnomalyEvent, DeadLetter, ReadingEvent } from '@etp/contracts';
import type { Logger } from '../common/logger.js';
import type { KafkaNames, TopicRole } from './names.js';

export type OutgoingEvent =
  | { topic: 'readings'; event: ReadingEvent }
  | { topic: 'anomalies'; event: AnomalyEvent }
  | { topic: 'deadLetter'; event: DeadLetter };

/** Dead letters have no key: their device is often exactly what could not be read. */
function messageKey(outgoing: OutgoingEvent): string | null {
  return outgoing.topic === 'deadLetter' ? null : outgoing.event.deviceId;
}

/**
 * Resolves only when all in-sync replicas have the events. A caller that acknowledges its own input after
 * that never loses a message.
 */
export class EventPublisher {
  private producer: Promise<KafkaJS.Producer> | undefined;

  constructor(
    private readonly kafka: KafkaJS.Kafka,
    private readonly names: KafkaNames,
    private readonly logger: Logger,
  ) {}

  async connect(): Promise<void> {
    await this.connected();
  }

  async publish(events: readonly OutgoingEvent[]): Promise<void> {
    if (events.length === 0) return;
    const producer = await this.connected();
    const byTopic = new Map<TopicRole, KafkaJS.Message[]>();
    for (const outgoing of events) {
      const messages = byTopic.get(outgoing.topic) ?? [];
      messages.push({ key: messageKey(outgoing), value: JSON.stringify(outgoing.event) });
      byTopic.set(outgoing.topic, messages);
    }
    try {
      await producer.sendBatch({
        topicMessages: [...byTopic].map(([role, messages]) => ({
          topic: this.names.topics[role],
          messages,
        })),
      });
    } catch (error) {
      if (isFatal(error)) await this.replaceProducer(producer);
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    const producer = this.producer;
    this.producer = undefined;
    await (await producer?.catch(() => undefined))?.disconnect();
  }

  private connected(): Promise<KafkaJS.Producer> {
    this.producer ??= this.open().catch((error: unknown) => {
      this.producer = undefined;
      throw error;
    });
    return this.producer;
  }

  private async open(): Promise<KafkaJS.Producer> {
    const producer = this.kafka.producer({
      kafkaJS: { idempotent: true, acks: -1, allowAutoTopicCreation: false, metadataMaxAge: 30_000 },
      // Waiting a few milliseconds lets messages from many MQTT connections share one request.
      'linger.ms': 5,
      retries: 10,
      // Fail within seconds while Kafka is away; the caller retries and reports itself as not ready.
      'message.timeout.ms': 10_000,
    });
    await producer.connect();
    return producer;
  }

  /** An idempotent producer that has hit a fatal error refuses everything from then on. */
  private async replaceProducer(broken: KafkaJS.Producer): Promise<void> {
    const current = await this.producer?.catch(() => undefined);
    if (current !== broken) return;
    this.producer = undefined;
    this.logger.warn('replacing the Kafka producer after a fatal error');
    await broken.disconnect().catch(() => undefined);
  }
}

function isFatal(error: unknown): boolean {
  return error instanceof Error && 'fatal' in error && error.fatal === true;
}

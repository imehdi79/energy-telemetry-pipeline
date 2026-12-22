import kafkaClient from '@confluentinc/kafka-javascript';
import type { KafkaConsumer, TopicPartition } from '@confluentinc/kafka-javascript';
import type { KafkaConfig } from '../common/config.js';
import { errorMessage } from '../common/errors.js';
import { CONNECTION_BACKOFF } from './client.js';
import { partitionPositions } from './lag.js';
import type { PartitionPosition } from './lag.js';
import type { KafkaNames } from './names.js';

/** Limit for one question, which may take several requests. */
const TIMEOUT_MS = 2_500;

export class KafkaUnavailableError extends Error {
  override readonly name = 'KafkaUnavailableError';
}

/** Runs one request with the time that is left for the question. */
type Request = <T>(
  start: (timeoutMs: number, done: (error: unknown, result: T) => void) => void,
) => Promise<T>;
type Question<T> = (consumer: KafkaConsumer, request: Request) => Promise<T>;

/**
 * Read-only questions to the cluster: is it there, how much is in a topic, how far is a group.
 *
 * This is a consumer that never subscribes, so it never becomes a member of its group. The admin client
 * looks like the natural choice, but librdkafka 2.16 aborts the whole process when a broker goes away while
 * an admin request for a group is on its way. The three calls used here do not share that code.
 *
 * Questions run one after another. Each blocks one of the four libuv threads while it waits, which the
 * other Kafka clients and DNS lookups need as well. It also means that nothing is on its way when the
 * client is closed, which the native code would not survive.
 */
export class KafkaMonitor {
  private readonly pending = new Map<string, Promise<unknown>>();
  private queue: Promise<unknown> = Promise.resolve();
  private consumer: KafkaConsumer | undefined;
  private closed = false;

  constructor(
    private readonly config: Pick<KafkaConfig, 'KAFKA_BROKERS'>,
    private readonly names: KafkaNames,
    private readonly groupId: string,
  ) {}

  /** Fails if the cluster does not answer, or if `migrate` has not created the topics yet. */
  async check(): Promise<void> {
    const existing = await this.ask('topics', async (consumer, request) => {
      const { topics } = await fetchMetadata(consumer, request);
      return new Set(topics.map(({ name }) => name));
    });
    const missing = Object.values(this.names.topics).filter((topic) => !existing.has(topic));
    if (missing.length > 0) throw new Error(`topics missing, run migrate: ${missing.join(', ')}`);
  }

  /** Where the group stands in each partition of a topic. */
  positions(topic: string): Promise<PartitionPosition[]> {
    return this.ask(`positions ${topic}`, async (consumer, request) => {
      const partitions = await fetchPartitions(consumer, request, topic);
      const committed = await request<{ partition: number; offset?: number | null }[]>((timeoutMs, done) =>
        consumer.committed(partitions, timeoutMs, done),
      );
      const watermarks = await fetchWatermarks(consumer, request, partitions);
      return partitionPositions(watermarks, committed);
    });
  }

  /** The same without a group: every partition stands at its oldest message. */
  watermarks(topic: string): Promise<PartitionPosition[]> {
    return this.ask(`watermarks ${topic}`, async (consumer, request) => {
      const partitions = await fetchPartitions(consumer, request, topic);
      return partitionPositions(await fetchWatermarks(consumer, request, partitions), []);
    });
  }

  /** Messages ever written to a topic, including those that retention has removed since. */
  async messageCount(topic: string): Promise<number> {
    return (await this.watermarks(topic)).reduce((sum, { end }) => sum + end, 0);
  }

  async disconnect(): Promise<void> {
    this.closed = true;
    await this.queue;
    const { consumer } = this;
    this.consumer = undefined;
    if (consumer) await new Promise<void>((resolve) => consumer.disconnect(() => resolve()));
  }

  /** Callers that ask the same thing at the same time share one answer, so an outage builds up no queue. */
  private ask<T>(key: string, question: Question<T>): Promise<T> {
    const known = this.pending.get(key) as Promise<T> | undefined;
    if (known) return known;
    const answer = this.queue
      .then(() => this.run(question))
      .finally(() => {
        this.pending.delete(key);
      });
    this.pending.set(key, answer);
    this.queue = answer.catch(() => undefined);
    return answer;
  }

  private async run<T>(question: Question<T>): Promise<T> {
    if (this.closed) throw new KafkaUnavailableError('the Kafka client is closed');
    const deadline = performance.now() + TIMEOUT_MS;
    const request: Request = (start) =>
      new Promise((resolve, reject) => {
        const timeoutMs = Math.max(1, Math.round(deadline - performance.now()));
        start(timeoutMs, (error, result) => (error ? reject(error) : resolve(result)));
      });
    try {
      this.consumer ??= await this.open(request);
      return await question(this.consumer, request);
    } catch (error) {
      throw new KafkaUnavailableError(errorMessage(error), { cause: error });
    }
  }

  /** The client is only kept once it has reached the cluster. From then on it reconnects by itself. */
  private async open(request: Request): Promise<KafkaConsumer> {
    const consumer = new kafkaClient.KafkaConsumer({
      'client.id': 'monitor',
      'metadata.broker.list': this.config.KAFKA_BROKERS.join(','),
      'group.id': this.groupId,
      'enable.auto.commit': false,
      'allow.auto.create.topics': false,
      'reconnect.backoff.ms': CONNECTION_BACKOFF.initialMs,
      'reconnect.backoff.max.ms': CONNECTION_BACKOFF.maxMs,
    });
    await request((timeout, done) => consumer.connect({ timeout }, done));
    return consumer;
  }
}

function fetchMetadata(consumer: KafkaConsumer, request: Request) {
  return request<kafkaClient.Metadata>((timeout, done) => consumer.getMetadata({ timeout }, done));
}

async function fetchPartitions(
  consumer: KafkaConsumer,
  request: Request,
  topic: string,
): Promise<TopicPartition[]> {
  const { topics } = await fetchMetadata(consumer, request);
  const partitions = topics.find(({ name }) => name === topic)?.partitions;
  if (!partitions) throw new Error(`topic ${topic} does not exist`);
  return partitions.map(({ id }) => ({ topic, partition: id })).sort((a, b) => a.partition - b.partition);
}

async function fetchWatermarks(
  consumer: KafkaConsumer,
  request: Request,
  partitions: readonly TopicPartition[],
) {
  const watermarks: { partition: number; low: number; high: number }[] = [];
  for (const { topic, partition } of partitions) {
    const { lowOffset, highOffset } = await request<kafkaClient.WatermarkOffsets>((timeoutMs, done) =>
      consumer.queryWatermarkOffsets(topic, partition, timeoutMs, done),
    );
    watermarks.push({ partition, low: lowOffset, high: highOffset });
  }
  return watermarks;
}

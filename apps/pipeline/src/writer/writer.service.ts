import type { KafkaJS } from '@confluentinc/kafka-javascript';
import { Inject, Injectable } from '@nestjs/common';
import type { OnApplicationBootstrap, OnApplicationShutdown, OnModuleDestroy } from '@nestjs/common';
import { Registry } from 'prom-client';
import type { WriterConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';
import { retry, RetryAbandonedError } from '../common/retry.js';
import { Database } from '../database/database.js';
import { EventPublisher } from '../kafka/event-publisher.js';
import { KafkaMonitor } from '../kafka/kafka-monitor.js';
import { lagOf } from '../kafka/lag.js';
import { CONSUMER_GROUPS } from '../kafka/names.js';
import type { KafkaNames } from '../kafka/names.js';
import { HealthRegistry } from '../operations/health-registry.js';
import { CONFIG, KAFKA, KAFKA_NAMES, LOGGER } from '../operations/tokens.js';
import { AnomalyStore, ReadingStore } from './event-store.js';
import type { EventStore } from './event-store.js';
import { parseRecords } from '../kafka/parse-records.js';
import { createWriterMetrics } from './writer-metrics.js';
import type { TopicPartitionLag, WriterMetrics } from './writer-metrics.js';

const BACKOFF = { initialMs: 200, maxMs: 2_000 };
/**
 * A batch is retried this long, then handed back and read again. In between, the consumer talks to the
 * broker, so a long database outage neither exceeds the poll interval (5 minutes) nor blocks a rebalance.
 */
const BATCH_RETRY_BUDGET_MS = 15_000;

@Injectable()
export class WriterService implements OnApplicationBootstrap, OnModuleDestroy, OnApplicationShutdown {
  private readonly metrics: WriterMetrics;
  private readonly stores: ReadonlyMap<string, EventStore<unknown>>;
  private readonly group: string;
  private readonly stopped = new AbortController();
  private consumer: KafkaJS.Consumer | undefined;
  private currentBatch: Promise<void> = Promise.resolve();

  constructor(
    @Inject(CONFIG) private readonly config: WriterConfig,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(KAFKA) private readonly kafka: KafkaJS.Kafka,
    @Inject(KAFKA_NAMES) names: KafkaNames,
    @Inject(EventPublisher) private readonly publisher: EventPublisher,
    @Inject(KafkaMonitor) private readonly monitor: KafkaMonitor,
    @Inject(Database) private readonly database: Database,
    @Inject(Registry) registry: Registry,
    @Inject(HealthRegistry) health: HealthRegistry,
  ) {
    this.group = names.group(CONSUMER_GROUPS.writer);
    this.metrics = createWriterMetrics(registry, () => this.readLag());
    this.stores = new Map<string, EventStore<unknown>>([
      [names.topics.readings, new ReadingStore(database, this.metrics)],
      [names.topics.anomalies, new AnomalyStore(database)],
    ]);
    health.add('kafka', () => monitor.check());
    health.add('consumer', () => {
      if (!this.consumer) throw new Error('not connected yet');
    });
    health.add('database', () => database.ping());
  }

  onApplicationBootstrap(): void {
    // Not awaited: the health endpoint has to answer while Kafka is still starting.
    void this.start();
  }

  /** New batches are refused, the one in progress is finished and committed. */
  async onModuleDestroy(): Promise<void> {
    this.stopped.abort();
    await this.currentBatch;
    await this.consumer?.disconnect();
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.publisher.disconnect(), this.monitor.disconnect(), this.database.close()]);
  }

  private async start(): Promise<void> {
    try {
      const consumer = await retry(() => this.subscribe(), {
        ...BACKOFF,
        signal: this.stopped.signal,
        onRetry: (error, attempt) => this.logger.warn({ error, attempt }, 'could not subscribe yet'),
      });
      // A shutdown that began meanwhile has not seen this consumer.
      if (this.stopped.signal.aborted) return await consumer.disconnect();
      this.consumer = consumer;
      this.logger.info({ group: this.group, topics: [...this.stores.keys()] }, 'writer started');
    } catch (error) {
      if (!(error instanceof RetryAbandonedError)) throw error;
    }
  }

  private async subscribe(): Promise<KafkaJS.Consumer> {
    const consumer = this.kafka.consumer({
      kafkaJS: {
        groupId: this.group,
        fromBeginning: true,
        autoCommit: false,
        allowAutoTopicCreation: false,
        // Topics that appear after the start are found within this time instead of five minutes.
        metadataMaxAge: 30_000,
        // The partitions of a writer that was killed wait this long for a new owner.
        sessionTimeout: 10_000,
        // Gives the broker a moment to fill a response: fewer and larger transactions under load.
        minBytes: 64 * 1_024,
        maxWaitTimeInMs: 200,
      },
      'js.consumer.max.batch.size': this.config.WRITER_BATCH_SIZE,
    });
    await consumer.connect();
    await consumer.subscribe({ topics: [...this.stores.keys()] });
    await consumer.run({
      eachBatchAutoResolve: false,
      eachBatch: (payload) => {
        this.currentBatch = this.handleBatch(consumer, payload);
        return this.currentBatch;
      },
    });
    return consumer;
  }

  /** Returning without resolving the offset makes the client read the same batch again. */
  private async handleBatch(consumer: KafkaJS.Consumer, payload: KafkaJS.EachBatchPayload): Promise<void> {
    if (this.stopped.signal.aborted) return;
    const { batch } = payload;
    const stopTimer = this.metrics.batchDuration.startTimer();
    try {
      await this.store(batch);
    } catch (error) {
      if (!(error instanceof RetryAbandonedError)) throw error;
      const { topic, partition } = batch;
      this.logger.error({ error: error.cause, topic, partition }, 'batch not stored, reading it again');
      return;
    }
    payload.resolveOffset(batch.lastOffset());
    await this.commit(consumer, batch);
    this.metrics.batchSize.observe(batch.messages.length);
    stopTimer();
  }

  private async store(batch: KafkaJS.Batch): Promise<void> {
    const store = this.stores.get(batch.topic);
    if (!store) throw new Error(`no store for topic ${batch.topic}`);
    const values = batch.messages.map((message) => message.value);
    const { accepted, rejected } = parseRecords(store.schema, batch.topic, values, new Date());
    await this.persistently('database', () => store.store(accepted));
    if (rejected.length === 0) return;
    await this.persistently('dead-letter topic', () =>
      this.publisher.publish(rejected.map((event) => ({ topic: 'deadLetter', event }))),
    );
  }

  private persistently(target: string, operation: () => Promise<void>): Promise<void> {
    return retry(operation, {
      ...BACKOFF,
      budgetMs: BATCH_RETRY_BUDGET_MS,
      signal: this.stopped.signal,
      onRetry: (error, attempt, delayMs) => {
        this.metrics.retries.inc();
        this.logger.warn({ error, target, attempt, delayMs }, 'write failed, trying again');
      },
    });
  }

  private async commit(consumer: KafkaJS.Consumer, batch: KafkaJS.Batch): Promise<void> {
    const { topic, partition } = batch;
    const offset = String(Number(batch.lastOffset()) + 1);
    try {
      await consumer.commitOffsets([{ topic, partition, offset }]);
    } catch (error) {
      // Safe to go on. Either a later commit covers this one, or the partition has moved to another writer
      // that reads the batch again and finds every row in place.
      this.logger.warn({ error, topic, partition, offset }, 'offset commit failed');
    }
  }

  private async readLag(): Promise<TopicPartitionLag[]> {
    try {
      const assigned = this.consumer?.assignment() ?? [];
      const topics = [...new Set(assigned.map(({ topic }) => topic))];
      const lags = await Promise.all(
        topics.map(async (topic) =>
          (await this.monitor.positions(topic)).map((entry) => ({
            topic,
            partition: entry.partition,
            lag: lagOf(entry),
          })),
        ),
      );
      return lags
        .flat()
        .filter((lag) => assigned.some((own) => own.topic === lag.topic && own.partition === lag.partition));
    } catch (error) {
      this.logger.warn({ error }, 'could not read the consumer lag');
      return [];
    }
  }
}

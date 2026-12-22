import { randomUUID } from 'node:crypto';
import type { KafkaJS } from '@confluentinc/kafka-javascript';
import { anomalyEventSchema, readingEventSchema } from '@etp/contracts';
import type { AnomalyEvent, ReadingEvent } from '@etp/contracts';
import { Inject, Injectable } from '@nestjs/common';
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Gauge, Registry } from 'prom-client';
import type { z } from 'zod';
import type { Logger } from '../../common/logger.js';
import { retry, RetryAbandonedError } from '../../common/retry.js';
import { CONSUMER_GROUPS } from '../../kafka/names.js';
import type { KafkaNames } from '../../kafka/names.js';
import { KAFKA, KAFKA_NAMES, LOGGER } from '../../operations/tokens.js';
import { PipelineStatusService } from '../pipeline-status.service.js';
import { StreamHub } from './stream-hub.js';

const BACKOFF = { initialMs: 500, maxMs: 2_000 };

/** Reads new events from Kafka and hands them to the stream clients. */
@Injectable()
export class LiveFeedService implements OnApplicationBootstrap, OnModuleDestroy {
  readonly hub: StreamHub;
  private readonly stopped = new AbortController();
  private readonly routes: ReadonlyMap<string, (values: unknown[]) => void>;
  private consumer: KafkaJS.Consumer | undefined;

  constructor(
    @Inject(KAFKA) private readonly kafka: KafkaJS.Kafka,
    @Inject(KAFKA_NAMES) private readonly names: KafkaNames,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(PipelineStatusService) status: PipelineStatusService,
    @Inject(Registry) registry: Registry,
  ) {
    const hub = new StreamHub(
      () => status.status(),
      (error) => logger.warn({ error }, 'no pipeline status for the stream'),
    );
    this.hub = hub;
    this.routes = new Map([
      [names.topics.readings, (values) => hub.pushReadings(validReadings(values))],
      [names.topics.anomalies, (values) => validAnomalies(values).forEach((event) => hub.pushAnomaly(event))],
    ]);
    new Gauge({
      name: 'api_stream_clients',
      help: 'Open event streams',
      registers: [registry],
      collect() {
        this.set(hub.clientCount);
      },
    });
  }

  onApplicationBootstrap(): void {
    this.hub.start();
    // Not awaited: the REST endpoints work without the live feed.
    void this.start();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped.abort();
    this.hub.stop();
    await this.consumer?.disconnect();
  }

  private async start(): Promise<void> {
    try {
      const consumer = await retry(() => this.subscribe(), {
        ...BACKOFF,
        signal: this.stopped.signal,
        onRetry: (error, attempt) => this.logger.warn({ error, attempt }, 'live feed not connected yet'),
      });
      // A shutdown that began meanwhile has not seen this consumer.
      if (this.stopped.signal.aborted) return await consumer.disconnect();
      this.consumer = consumer;
    } catch (error) {
      if (!(error instanceof RetryAbandonedError)) throw error;
    }
  }

  private async subscribe(): Promise<KafkaJS.Consumer> {
    const consumer = this.kafka.consumer({
      kafkaJS: {
        // A group of its own per process: every instance needs all events, and only the new ones.
        groupId: this.names.group(`${CONSUMER_GROUPS.stream}-${randomUUID()}`),
        fromBeginning: false,
        autoCommit: false,
        allowAutoTopicCreation: false,
        // Topics that appear after the start are found within this time instead of five minutes.
        metadataMaxAge: 30_000,
        maxWaitTimeInMs: 200,
      },
      'js.consumer.max.batch.size': 500,
    });
    await consumer.connect();
    await consumer.subscribe({ topics: [...this.routes.keys()] });
    await consumer.run({
      eachBatch: ({ batch }) => {
        // Parsing is the expensive part, and pointless while nobody listens.
        if (this.hub.clientCount > 0) this.routes.get(batch.topic)?.(batch.messages.map(parseJson));
        return Promise.resolve();
      },
    });
    return consumer;
  }
}

function parseJson({ value }: { value: Buffer | null }): unknown {
  try {
    return JSON.parse(value?.toString('utf8') ?? '');
  } catch {
    return undefined;
  }
}

/** Leaves invalid events out without a word: the writer sends them to the dead-letter topic. */
function validOnly<T>(schema: z.ZodType<T>): (values: readonly unknown[]) => T[] {
  return (values) =>
    values.flatMap((value) => {
      const result = schema.safeParse(value);
      return result.success ? [result.data] : [];
    });
}

const validReadings = validOnly(readingEventSchema as z.ZodType<ReadingEvent>);
const validAnomalies = validOnly(anomalyEventSchema as z.ZodType<AnomalyEvent>);

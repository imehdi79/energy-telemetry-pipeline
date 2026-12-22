import type { KafkaJS } from '@confluentinc/kafka-javascript';
import type { DlqReason } from '@etp/contracts';
import type { ReplayConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';
import { retry } from '../common/retry.js';
import { createKafka } from '../kafka/client.js';
import { EventPublisher } from '../kafka/event-publisher.js';
import type { OutgoingEvent } from '../kafka/event-publisher.js';
import { KafkaMonitor } from '../kafka/kafka-monitor.js';
import type { PartitionPosition } from '../kafka/lag.js';
import { CONSUMER_GROUPS, kafkaNames } from '../kafka/names.js';
import { LateReadings } from './late-readings.js';
import type { ReplayOptions } from './replay-options.js';
import { reprocess } from './reprocess.js';

const HOUR_MS = 60 * 60 * 1_000;
const IDLE_TIMEOUT_MS = 60_000;
const PUBLISH_RETRY = { initialMs: 200, maxMs: 2_000, budgetMs: 30_000 };

export interface ReplayReport {
  read: number;
  accepted: number;
  stillInvalid: Partial<Record<DlqReason, number>>;
  filteredOut: number;
  unreadable: number;
  /** Hours whose aggregates were recomputed because the refresh policies do not reach that far back. */
  refreshedHours: number;
}

/**
 * Reads the dead letters that exist now and publishes those that pass today's validation. Letters that are
 * still invalid are only reported: writing them back would make every replay find them again.
 *
 * The group moves on only after a complete run, which includes the aggregates of old readings. With `reason`
 * it stays where it is, because a commit would also skip the letters that were filtered out. Reading a letter
 * twice is harmless: storage is idempotent.
 */
export async function replayDeadLetters(
  config: ReplayConfig,
  options: ReplayOptions,
  logger: Logger,
): Promise<ReplayReport> {
  const kafka = createKafka(config, 'replay-dlq', logger);
  const names = kafkaNames(config.KAFKA_TOPIC_PREFIX);
  const topic = names.topics.deadLetter;
  const groupId = names.group(CONSUMER_GROUPS.replay);
  const commit = !options.dryRun && options.reason === undefined;
  const report: ReplayReport = {
    read: 0,
    accepted: 0,
    stillInvalid: {},
    filteredOut: 0,
    unreadable: 0,
    refreshedHours: 0,
  };
  const lateReadings = new LateReadings(config.DATABASE_URL, logger);

  const monitor = new KafkaMonitor(config, names, groupId);
  const publisher = new EventPublisher(kafka, names, logger);
  try {
    const positions = options.fromBeginning
      ? await monitor.watermarks(topic)
      : await monitor.positions(topic);
    const pending = positions.filter(({ position, end }) => position < end);
    if (pending.length === 0) return report;

    const handle = async (messages: KafkaJS.KafkaMessage[]) => {
      const outgoing: OutgoingEvent[] = [];
      for (const { value, offset } of messages) {
        const outcome = reprocess(value, options.reason, config.KAFKA_TOPIC_PREFIX);
        report.read += 1;
        if (outcome.kind === 'accepted') {
          report.accepted += 1;
          outgoing.push(outcome.outgoing);
        } else if (outcome.kind === 'still_invalid') {
          const { reason, detail } = outcome;
          report.stillInvalid[reason] = (report.stillInvalid[reason] ?? 0) + 1;
          logger.warn({ offset, reason, detail }, 'still invalid');
        } else if (outcome.kind === 'unreadable') {
          report.unreadable += 1;
          logger.warn({ offset, detail: outcome.detail }, 'not a dead letter this version can read');
        } else {
          report.filteredOut += 1;
        }
      }
      if (options.dryRun) return;
      await retry(() => publisher.publish(outgoing), {
        ...PUBLISH_RETRY,
        signal: new AbortController().signal,
        onRetry: (error, attempt) => logger.warn({ error, attempt }, 'publish failed, trying again'),
      });
      for (const { topic: role, event } of outgoing) if (role === 'readings') lateReadings.add(event);
    };
    const complete = async () => {
      const ranges = await lateReadings.refresh();
      report.refreshedHours = ranges.reduce((sum, { from, to }) => sum + (+to - +from) / HOUR_MS, 0);
    };
    await readUntilEnd({ kafka, topic, groupId, pending, commit }, handle, complete);
    return report;
  } finally {
    await Promise.all([publisher.disconnect(), monitor.disconnect()]);
  }
}

interface Source {
  kafka: KafkaJS.Kafka;
  topic: string;
  groupId: string;
  pending: readonly PartitionPosition[];
  commit: boolean;
}

/**
 * Hands over all messages up to the `end` offsets taken at the start. Later arrivals wait for the next run.
 * The offsets are committed at the very end, after `complete`.
 */
async function readUntilEnd(
  { kafka, topic, groupId, pending, commit }: Source,
  handle: (messages: KafkaJS.KafkaMessage[]) => Promise<void>,
  complete: () => Promise<void>,
): Promise<void> {
  const consumer = kafka.consumer({
    kafkaJS: { groupId, fromBeginning: true, autoCommit: false, allowAutoTopicCreation: false },
    'js.consumer.max.batch.size': 500,
  });
  const ends = new Map(pending.map(({ partition, end }) => [partition, end]));
  const next = new Map(pending.map(({ partition, position }) => [partition, position]));
  const done = Promise.withResolvers<void>();
  const watchdog = setTimeout(
    () => done.reject(new Error('no dead letters arrived for a minute; is another replay running?')),
    IDLE_TIMEOUT_MS,
  );

  try {
    await consumer.connect();
    await consumer.subscribe({ topics: [topic] });
    for (const { partition, position } of pending) {
      consumer.seek({ topic, partition, offset: String(position) });
    }
    await consumer.run({
      eachBatchAutoResolve: false,
      eachBatch: async ({ batch, resolveOffset }) => {
        const { partition } = batch;
        const start = next.get(partition);
        const end = ends.get(partition);
        if (start === undefined || end === undefined || start >= end) {
          resolveOffset(batch.lastOffset());
          return;
        }
        const messages = batch.messages.filter(
          ({ offset }) => Number(offset) >= start && Number(offset) < end,
        );
        try {
          await handle(messages);
          next.set(partition, Math.min(end, Number(batch.lastOffset()) + 1));
        } catch (error) {
          done.reject(error);
          return;
        }
        resolveOffset(batch.lastOffset());
        watchdog.refresh();
        if ([...ends].every(([id, last]) => next.get(id)! >= last)) done.resolve();
      },
    });
    await done.promise;
    clearTimeout(watchdog);
    await complete();
    if (!commit) return;
    await consumer.commitOffsets(
      pending.map(({ partition, end }) => ({ topic, partition, offset: String(end) })),
    );
  } finally {
    clearTimeout(watchdog);
    await consumer.disconnect();
  }
}

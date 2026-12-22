import { KafkaJS } from '@confluentinc/kafka-javascript';
import { deadLetterSchema, KAFKA_TOPICS, MQTT_ROOT } from '@etp/contracts';
import type { DeadLetter } from '@etp/contracts';
import { setTimeout as sleep } from 'node:timers/promises';
import { poll } from './polling.js';
import { settings } from './settings.js';

/** After the expected number has arrived: time for one too many to show up. */
const SETTLE_MS = 2_000;

/**
 * Reads the dead-letter topic from the beginning and keeps what belongs to the run. Its topic holds the run
 * id, also for messages whose payload is not readable.
 */
export async function readDeadLetters(runId: string, expected: number): Promise<DeadLetter[]> {
  const kafka = new KafkaJS.Kafka({
    kafkaJS: { brokers: settings.kafkaBrokers.split(','), logLevel: KafkaJS.logLevel.NOTHING },
  });
  const consumer = kafka.consumer({
    kafkaJS: { groupId: `e2e-${runId}-${Date.now()}`, fromBeginning: true, autoCommit: false },
  });
  const found: DeadLetter[] = [];
  await consumer.connect();
  try {
    await consumer.subscribe({ topic: settings.kafkaTopicPrefix + KAFKA_TOPICS.deadLetter });
    await consumer.run({
      eachMessage: async ({ message }) => {
        const letter = deadLetterSchema.parse(JSON.parse(String(message.value)));
        if (letter.source.topic.startsWith(`${MQTT_ROOT}/run-${runId}-`)) found.push(letter);
      },
    });
    await poll(
      async () => found.length,
      (count) => count >= expected,
      { timeoutMs: 60_000 },
    );
    await sleep(SETTLE_MS);
  } finally {
    await consumer.disconnect();
  }
  return found;
}

export function countByReason(letters: readonly DeadLetter[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { reason } of letters) counts[reason] = (counts[reason] ?? 0) + 1;
  return counts;
}

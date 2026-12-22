import type { KafkaJS } from '@confluentinc/kafka-javascript';
import type { Logger } from '../common/logger.js';
import type { KafkaNames, TopicRole } from './names.js';

const DAY_MS = 24 * 60 * 60 * 1_000;

const TOPIC_SETTINGS: Record<TopicRole, { partitions: number; retentionDays: number }> = {
  readings: { partitions: 6, retentionDays: 7 },
  anomalies: { partitions: 3, retentionDays: 30 },
  deadLetter: { partitions: 1, retentionDays: 30 },
};

/** Creates the topics that are missing and returns their names. Existing topics are left as they are. */
export async function createTopics(
  admin: KafkaJS.Admin,
  names: KafkaNames,
  replicationFactor: number,
  logger: Logger,
): Promise<string[]> {
  const existing = new Set(await admin.listTopics({ timeout: 10_000 }));
  const missing = (Object.keys(TOPIC_SETTINGS) as TopicRole[])
    .map((role) => ({ topic: names.topics[role], ...TOPIC_SETTINGS[role] }))
    .filter(({ topic }) => !existing.has(topic));
  if (missing.length === 0) return [];

  await admin.createTopics({
    timeout: 10_000,
    topics: missing.map(({ topic, partitions, retentionDays }) => ({
      topic,
      numPartitions: partitions,
      replicationFactor,
      configEntries: [{ name: 'retention.ms', value: String(retentionDays * DAY_MS) }],
    })),
  });
  for (const { topic, partitions, retentionDays } of missing) {
    logger.info({ topic, partitions, retentionDays, replicationFactor }, 'topic created');
  }
  return missing.map(({ topic }) => topic);
}

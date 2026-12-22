import type { MigrateConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';
import { retry } from '../common/retry.js';
import { migrateDatabase } from '../database/migrate.js';
import { createKafka } from '../kafka/client.js';
import { createTopics } from '../kafka/create-topics.js';
import { kafkaNames } from '../kafka/names.js';

/** Long enough for a database and a broker that were started together with this command. */
const STARTUP = { initialMs: 500, maxMs: 5_000, budgetMs: 60_000 };

export async function migrate(config: MigrateConfig, logger: Logger): Promise<void> {
  const { signal } = new AbortController();
  const patiently = <T>(target: string, operation: () => Promise<T>) =>
    retry(operation, {
      ...STARTUP,
      signal,
      onRetry: (error, attempt) => logger.warn({ error, attempt }, `${target} not ready yet`),
    });

  const migrations = await patiently('database', () => migrateDatabase(config.DATABASE_URL, logger));
  const topics = await patiently('Kafka', () => createMissingTopics(config, logger));
  logger.info({ migrations, topics }, 'database and topics are up to date');
}

async function createMissingTopics(config: MigrateConfig, logger: Logger): Promise<string[]> {
  const admin = createKafka(config, 'migrate', logger).admin();
  await admin.connect();
  try {
    const names = kafkaNames(config.KAFKA_TOPIC_PREFIX);
    return await createTopics(admin, names, config.KAFKA_REPLICATION_FACTOR, logger);
  } finally {
    await admin.disconnect();
  }
}

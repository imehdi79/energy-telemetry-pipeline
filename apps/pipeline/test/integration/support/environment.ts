import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import { describe } from 'vitest';
import {
  apiConfigSchema,
  loadConfig,
  migrateConfigSchema,
  writerConfigSchema,
} from '../../../src/common/config.js';
import { createLogger, NestLogger } from '../../../src/common/logger.js';
import { createKafka } from '../../../src/kafka/client.js';
import { EventPublisher } from '../../../src/kafka/event-publisher.js';
import { KafkaMonitor } from '../../../src/kafka/kafka-monitor.js';
import { kafkaNames } from '../../../src/kafka/names.js';
import { migrate } from '../../../src/migrate/migrate.js';

const REQUIRED = ['TEST_DATABASE_URL', 'TEST_KAFKA_BROKERS', 'TEST_MQTT_URL'] as const;
const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length > 0) console.warn(`Integration tests skipped: ${missing.join(', ')} not set`);

/** `describe` for tests that need PostgreSQL, Kafka and an MQTT broker. */
export const describeIntegration = describe.skipIf(missing.length > 0);

export const logger = createLogger('test', process.env.TEST_LOG_LEVEL ?? 'silent');

export type Environment = Awaited<ReturnType<typeof createEnvironment>>;

/** A database and a set of topics of its own, so that test files and other users of the servers do not meet. */
export async function createEnvironment() {
  const id = randomBytes(4).toString('hex');
  const database = `etp_test_${id}`;
  const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
  databaseUrl.pathname = `/${database}`;
  const env = {
    DATABASE_URL: databaseUrl.href,
    KAFKA_BROKERS: process.env.TEST_KAFKA_BROKERS!,
    KAFKA_TOPIC_PREFIX: `test-${id}-`,
    MQTT_URL: process.env.TEST_MQTT_URL!,
    LOG_LEVEL: 'silent',
  };
  await onServer(`CREATE DATABASE ${database}`);
  await migrate(loadConfig(migrateConfigSchema, env), logger);

  const names = kafkaNames(env.KAFKA_TOPIC_PREFIX);
  const kafka = createKafka(loadConfig(writerConfigSchema, env), 'test', logger);
  const publisher = new EventPublisher(kafka, names, logger);
  const monitor = new KafkaMonitor(loadConfig(writerConfigSchema, env), names, names.group('writer'));
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2 });
  // Dropping the database below ends the idle connections, which the pool reports as an error.
  pool.on('error', () => undefined);

  return {
    id,
    env,
    names,
    kafka,
    publisher,
    monitor,
    apiConfig: loadConfig(apiConfigSchema, env),
    writerConfig: loadConfig(writerConfigSchema, env),
    async sql<Row extends pg.QueryResultRow>(text: string, values: unknown[] = []): Promise<Row[]> {
      return (await pool.query<Row>(text, values)).rows;
    },
    async cleanUp(): Promise<void> {
      await Promise.all([publisher.disconnect(), monitor.disconnect(), pool.end()]);
      const admin = kafka.admin();
      await admin.connect();
      await admin.deleteTopics({ topics: Object.values(names.topics) });
      await admin.disconnect();
      await onServer(`DROP DATABASE ${database} WITH (FORCE)`);
    },
  };
}

async function onServer(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

export interface RunningRole {
  url: string;
  stop(): Promise<void>;
}

export async function startRole(
  module: DynamicModule,
  configure?: (app: NestExpressApplication) => void,
): Promise<RunningRole> {
  const app = await NestFactory.create<NestExpressApplication>(module, { logger: new NestLogger(logger) });
  configure?.(app);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, stop: () => app.close() };
}

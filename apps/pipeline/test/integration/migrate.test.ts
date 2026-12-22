import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadConfig, migrateConfigSchema } from '../../src/common/config.js';
import { MIGRATIONS } from '../../src/database/migrations/index.js';
import { migrate } from '../../src/migrate/migrate.js';
import { createEnvironment, describeIntegration, logger } from './support/environment.js';
import type { Environment } from './support/environment.js';

describeIntegration('migrate', () => {
  let environment: Environment;

  beforeAll(async () => {
    environment = await createEnvironment();
  });
  afterAll(() => environment.cleanUp());

  it('can run again, also twice at the same time', async () => {
    const config = loadConfig(migrateConfigSchema, environment.env);
    await Promise.all([migrate(config, logger), migrate(config, logger)]);
    const applied = await environment.sql('SELECT id FROM schema_migrations ORDER BY id');
    expect(applied).toEqual(MIGRATIONS.map(({ id }) => ({ id })));
  });

  it('creates the topics with their partitions', async () => {
    const { topics } = environment.names;
    const partitions = await Promise.all(
      [topics.readings, topics.anomalies, topics.deadLetter].map(
        async (topic) => (await environment.monitor.watermarks(topic)).length,
      ),
    );
    expect(partitions).toEqual([6, 3, 1]);
  });

  it('sets up compression, retention and refreshes', async () => {
    const jobs = await environment.sql<{ job: string }>(
      `SELECT hypertable_name || ' ' || proc_name AS job
         FROM timescaledb_information.jobs WHERE hypertable_name IS NOT NULL ORDER BY 1`,
    );
    expect(jobs.map(({ job }) => job)).toEqual([
      'readings policy_compression',
      'readings policy_retention',
      'readings_1h policy_refresh_continuous_aggregate',
      'readings_1m policy_refresh_continuous_aggregate',
      'writer_stats policy_retention',
    ]);
  });
});

import type { DeadLetter, ReadingEvent } from '@etp/contracts';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { loadConfig, replayConfigSchema } from '../../src/common/config.js';
import { createDeadLetter } from '../../src/kafka/dead-letter.js';
import type { ReplayOptions } from '../../src/replay/replay-options.js';
import { replayDeadLetters } from '../../src/replay/replay.js';
import { WriterModule } from '../../src/writer/writer.module.js';
import { createEnvironment, describeIntegration, logger, startRole } from './support/environment.js';
import type { Environment } from './support/environment.js';
import { meterReading } from './support/events.js';
import { readTopic } from './support/kafka.js';

/** Long ago on purpose: the letters must be judged by the time they were refused, not by today. */
const FAILED_AT = new Date('2026-01-10T08:00:00.000Z');
const ALL: ReplayOptions = { dryRun: false, reason: undefined, fromBeginning: false };

describeIntegration('replay-dlq', () => {
  let environment: Environment;

  const letter = (
    reason: DeadLetter['reason'],
    system: DeadLetter['source']['system'],
    topic: string,
    body: unknown,
  ) =>
    createDeadLetter({
      reason,
      detail: 'refused by an older version',
      source: { system, topic },
      payload: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
      now: FAILED_AT,
    });
  const replay = (options: Partial<ReplayOptions> = {}) =>
    replayDeadLetters(loadConfig(replayConfigSchema, environment.env), { ...ALL, ...options }, logger);

  beforeAll(async () => {
    environment = await createEnvironment();
    const { topics } = environment.names;
    const message = {
      v: 1,
      deviceId: 'fixed-1',
      type: 'smart_meter',
      seq: 1,
      ts: '2026-01-10T07:59:00Z',
      metrics: { voltage_v: 230 },
    };
    const letters = [
      letter('schema_violation', 'mqtt', 'telemetry/v1/site/fixed-1/readings', message),
      letter('invalid_json', 'mqtt', 'telemetry/v1/site/fixed-1/readings', '{broken'),
      letter('schema_violation', 'kafka', topics.readings, meterReading('fixed-2', FAILED_AT)),
      letter('schema_violation', 'kafka', topics.readings, { v: 1 }),
    ];
    await environment.publisher.publish(letters.map((event) => ({ topic: 'deadLetter', event })));
  });
  afterAll(() => environment.cleanUp());

  it('only reports on a dry run', async () => {
    expect(await replay({ dryRun: true })).toEqual({
      read: 4,
      accepted: 2,
      stillInvalid: { invalid_json: 1, schema_violation: 1 },
      filteredOut: 0,
      unreadable: 0,
      refreshedHours: 0,
    });
    expect(await environment.monitor.messageCount(environment.names.topics.readings)).toBe(0);
  });

  it('filters by reason without giving up the other letters', async () => {
    expect(await replay({ reason: 'invalid_json' })).toMatchObject({ read: 4, accepted: 0, filteredOut: 3 });
  });

  it('publishes what is valid today, and does not write the rest back', async () => {
    expect(await replay()).toMatchObject({ read: 4, accepted: 2 });
    const events = (await readTopic(environment, environment.names.topics.readings, 2)) as ReadingEvent[];
    expect(events.map(({ id }) => id).toSorted()).toEqual([
      'fixed-1@2026-01-10T07:59:00.000Z',
      'fixed-2@2026-01-10T08:00:00.000Z',
    ]);
    expect(await environment.monitor.messageCount(environment.names.topics.deadLetter)).toBe(4);
  });

  it('goes on where the last run ended, unless told otherwise', async () => {
    expect(await replay()).toMatchObject({ read: 0 });
    expect(await replay({ fromBeginning: true, dryRun: true })).toMatchObject({ read: 4 });
  });

  it('brings readings into the aggregates that are too old for the refresh policies', async () => {
    const hour = 3_600_000;
    const bucket = Math.floor(Date.now() / hour) * hour - 30 * 24 * hour;
    const at = (seconds: number) => new Date(bucket + seconds * 1_000);
    const reading = (deviceId: string, time: Date, voltage: number) =>
      meterReading(deviceId, time, { voltage_v: voltage });
    const aggregate = async (view: string) =>
      environment.sql(
        `SELECT device_id AS id, avg, count::int FROM ${view} WHERE bucket = $1 ORDER BY device_id`,
        [at(0)],
      );
    const writer = await startRole(WriterModule.forRoot(environment.writerConfig, logger));
    try {
      // A past that is stored and materialised already.
      const stored = [
        reading('old', at(1), 220),
        reading('other', at(1), 200),
        reading('new', new Date(), 230),
      ];
      await environment.publisher.publish(stored.map((event) => ({ topic: 'readings', event })));
      await vi.waitFor(
        async () => {
          const devices = await environment.sql(
            `SELECT FROM devices WHERE device_id IN ('old', 'other', 'new')`,
          );
          expect(devices).toHaveLength(3);
        },
        { timeout: 30_000, interval: 100 },
      );
      for (const view of ['readings_1m', 'readings_1h']) {
        await environment.sql(
          `CALL refresh_continuous_aggregate('${view}', NULL, now() - INTERVAL '2 hours')`,
        );
      }

      // Compressed like every chunk of that age, which must not keep the late reading out.
      await environment.sql(
        `SELECT compress_chunk(chunk) FROM show_chunks('readings', older_than => INTERVAL '7 days') AS chunk`,
      );
      await replay();

      const { topics } = environment.names;
      const event = letter('schema_violation', 'kafka', topics.readings, reading('old', at(2), 240));
      await environment.publisher.publish([{ topic: 'deadLetter', event }]);
      expect(await replay()).toMatchObject({ read: 1, accepted: 1, refreshedHours: 1 });
      for (const view of ['readings_1m', 'readings_1h']) {
        expect(await aggregate(view)).toEqual([
          { id: 'old', avg: 230, count: 2 },
          { id: 'other', avg: 200, count: 1 },
        ]);
      }
      expect(await replay()).toMatchObject({ read: 0 });
    } finally {
      await writer.stop();
    }
  });
});

import type { DeadLetter, ReadingEvent } from '@etp/contracts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadConfig, replayConfigSchema } from '../../src/common/config.js';
import { createDeadLetter } from '../../src/kafka/dead-letter.js';
import type { ReplayOptions } from '../../src/replay/replay-options.js';
import { replayDeadLetters } from '../../src/replay/replay.js';
import { createEnvironment, describeIntegration, logger } from './support/environment.js';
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
});

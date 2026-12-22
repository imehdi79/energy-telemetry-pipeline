import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { OutgoingEvent } from '../../src/kafka/event-publisher.js';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WriterModule } from '../../src/writer/writer.module.js';
import { createEnvironment, describeIntegration, logger, startRole } from './support/environment.js';
import type { Environment, RunningRole } from './support/environment.js';
import { meterReading, secondsAgo, spike } from './support/events.js';
import { produceRaw, readDeadLetters, rewindGroup } from './support/kafka.js';

const PATIENCE = { timeout: 40_000, interval: 100 };

describeIntegration('writer', () => {
  let environment: Environment;
  let writer: RunningRole | undefined;

  beforeAll(async () => {
    environment = await createEnvironment();
  });
  afterEach(async () => {
    await writer?.stop();
    writer = undefined;
  });
  afterAll(() => environment.cleanUp());

  const start = async () => {
    writer = await startRole(WriterModule.forRoot(environment.writerConfig, logger));
  };
  const publishReadings = (events: ReturnType<typeof meterReading>[]) =>
    environment.publisher.publish(events.map((event): OutgoingEvent => ({ topic: 'readings', event })));
  const totals = async () => {
    const [row] = await environment.sql<{ stored: number; duplicates: number }>(
      'SELECT stored::int, duplicates::int FROM writer_totals',
    );
    return row!;
  };
  const caughtUp = () =>
    vi.waitFor(async () => {
      const { names, monitor } = environment;
      const positions = await Promise.all(
        [names.topics.readings, names.topics.anomalies].map((topic) => monitor.positions(topic)),
      );
      expect(positions.flat().every(({ position, end }) => position === end)).toBe(true);
    }, PATIENCE);

  it('stores every value once, whatever is delivered twice', async () => {
    const readings = Array.from({ length: 200 }, (_, index) =>
      meterReading(`dup-${index % 10}`, secondsAgo(200 - index)),
    );
    await start();
    await publishReadings(readings);
    await publishReadings(readings.slice(0, 50));
    await caughtUp();
    expect(await totals()).toEqual({ stored: 400, duplicates: 100 });
    expect(await environment.sql(`SELECT count(*)::int FROM readings`)).toEqual([{ count: 400 }]);
    const [stats] = await environment.sql(
      'SELECT sum(stored)::int AS stored, sum(duplicates)::int AS duplicates FROM writer_stats',
    );
    expect(stats).toEqual({ stored: 400, duplicates: 100 });
  });

  it('stores nothing twice after a crash between the database commit and the offset commit', async () => {
    const before = await totals();
    // The state such a crash leaves behind: all rows are there, but the group does not know it.
    const { names } = environment;
    await rewindGroup(environment, names.group('writer'), names.topics.readings);

    await start();
    await caughtUp();
    expect(await totals()).toEqual({ stored: before.stored, duplicates: before.duplicates + 500 });
  });

  it('commits the batch that a shutdown finds in the middle of its transaction', async () => {
    const before = await totals();
    const blocker = new pg.Client({ connectionString: environment.env.DATABASE_URL });
    await blocker.connect();
    await blocker.query('BEGIN');
    await blocker.query('LOCK TABLE writer_totals IN ACCESS EXCLUSIVE MODE');

    await start();
    await publishReadings([meterReading('shutdown', secondsAgo(1))]);
    await vi.waitFor(async () => {
      const waiting = await environment.sql(
        `SELECT pid FROM pg_stat_activity
          WHERE datname = current_database() AND application_name = 'etp-writer' AND wait_event_type = 'Lock'`,
      );
      expect(waiting).toHaveLength(1);
    }, PATIENCE);
    const stopped = writer!.stop();
    writer = undefined;
    // Long enough for the shutdown to reach the writer while its transaction still waits.
    await sleep(300);
    await blocker.query('ROLLBACK');
    await blocker.end();
    await stopped;

    const positions = await environment.monitor.positions(environment.names.topics.readings);
    expect(positions.every(({ position, end }) => position === end)).toBe(true);
    expect(await totals()).toEqual({ stored: before.stored + 2, duplicates: before.duplicates });
  });

  it('keeps the newest value and never moves last_seen back', async () => {
    const [early, now] = [secondsAgo(3_000), secondsAgo(1)];
    await start();
    await publishReadings([meterReading('order', now, { voltage_v: 231 })]);
    await caughtUp();
    await publishReadings([meterReading('order', early, { voltage_v: 225 })]);
    await caughtUp();
    const device = await environment.sql(
      `SELECT first_seen, last_seen, value FROM devices JOIN latest_readings USING (device_id)
        WHERE device_id = 'order'`,
    );
    expect(device).toEqual([{ first_seen: early, last_seen: now, value: 231 }]);
  });

  it('brings late data into aggregates that were materialised before', async () => {
    const hour = 3_600_000;
    const bucket = new Date(Math.floor(Date.now() / hour) * hour - 5 * hour);
    const at = (seconds: number) => new Date(bucket.getTime() + seconds * 1_000);
    const refresh = async () => {
      const jobs = await environment.sql<{ job_id: number }>(
        `SELECT job_id FROM timescaledb_information.jobs
          WHERE proc_name = 'policy_refresh_continuous_aggregate'`,
      );
      for (const { job_id } of jobs) await environment.sql(`CALL run_job(${job_id})`);
    };
    const aggregate = (view: string) =>
      environment.sql(
        `SELECT avg, min, max, count::int FROM ${view} WHERE device_id = 'late' AND bucket = $1`,
        [bucket],
      );

    await start();
    await publishReadings([meterReading('late', at(1), { voltage_v: 220 })]);
    await caughtUp();
    await refresh();
    expect(await aggregate('readings_1h')).toEqual([{ avg: 220, min: 220, max: 220, count: 1 }]);

    await publishReadings([meterReading('late', at(2), { voltage_v: 240 })]);
    await caughtUp();
    await refresh();
    for (const view of ['readings_1m', 'readings_1h']) {
      expect(await aggregate(view)).toEqual([{ avg: 230, min: 220, max: 240, count: 2 }]);
    }
  });

  it('stores an anomaly once', async () => {
    const event = spike(randomUUID(), 'dup-1', secondsAgo(5));
    await start();
    for (let index = 0; index < 3; index += 1) {
      await environment.publisher.publish([{ topic: 'anomalies', event }]);
    }
    await caughtUp();
    expect(await environment.sql('SELECT id, kind, value FROM anomalies')).toEqual([
      { id: event.id, kind: 'spike', value: 9_000 },
    ]);
  });

  it('moves records that break the contract to the dead-letter topic and goes on', async () => {
    const { topics } = environment.names;
    const good = meterReading('after-poison', secondsAgo(1));
    await start();
    await produceRaw(environment, topics.readings, ['{broken', '{"v":1}', JSON.stringify(good)]);
    await produceRaw(environment, topics.anomalies, ['{"v":2}']);
    await caughtUp();
    const letters = await readDeadLetters(environment, 3);
    const summary = letters.map(({ reason, source }) => `${reason} ${source.system} ${source.topic}`);
    expect(summary.toSorted()).toEqual(
      [
        `invalid_json kafka ${topics.readings}`,
        `schema_violation kafka ${topics.anomalies}`,
        `schema_violation kafka ${topics.readings}`,
      ].toSorted(),
    );
    expect(
      await environment.sql(`SELECT device_id FROM devices WHERE device_id = 'after-poison'`),
    ).toHaveLength(1);
  });

  describe('as a process', () => {
    const processes: ChildProcess[] = [];
    afterEach(() => processes.forEach((child) => child.kill('SIGKILL')));

    const spawnWriter = () => {
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(new URL('../../src/main.ts', import.meta.url)), 'writer'],
        {
          env: { ...process.env, ...environment.env, HTTP_PORT: '0', WRITER_BATCH_SIZE: '20' },
          stdio: 'ignore',
        },
      );
      processes.push(child);
      return child;
    };
    const storedValues = async () => {
      const [row] = await environment.sql<{ count: number }>(
        `SELECT count(*)::int FROM readings WHERE device_id LIKE 'kill-%'`,
      );
      return row!.count;
    };

    it('loses and repeats nothing when it is killed in the middle of the work', async () => {
      const count = 6_000;
      const readings = Array.from({ length: count }, (_, index) =>
        meterReading(`kill-${index % 60}`, new Date(Date.now() - index * 10)),
      );
      const before = await totals();
      await publishReadings(readings);

      const victim = spawnWriter();
      await vi.waitFor(async () => expect(await storedValues()).toBeGreaterThan(0), {
        timeout: 30_000,
        interval: 5,
      });
      victim.kill('SIGKILL');
      expect(await storedValues()).toBeLessThan(count * 2);

      spawnWriter();
      await caughtUp();
      expect(await storedValues()).toBe(count * 2);
      expect((await totals()).stored).toBe(before.stored + count * 2);
    });
  });
});

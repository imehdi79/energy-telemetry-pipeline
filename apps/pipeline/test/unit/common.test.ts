import { describe, expect, it, vi } from 'vitest';
import { usage } from '../../src/cli/commands.js';
import { ConfigError, ingestConfigSchema, loadConfig, writerConfigSchema } from '../../src/common/config.js';
import { createLogger } from '../../src/common/logger.js';
import { backoffDelay, retry, RetryAbandonedError } from '../../src/common/retry.js';
import { SingleFlightCache } from '../../src/common/single-flight-cache.js';
import { pendingMigrations } from '../../src/database/migrate.js';
import { hourRanges } from '../../src/database/refresh-aggregates.js';
import { MIGRATIONS } from '../../src/database/migrations/index.js';
import { lagOf, partitionPositions } from '../../src/kafka/lag.js';
import { HealthRegistry } from '../../src/operations/health-registry.js';
import { parseReplayOptions } from '../../src/replay/replay-options.js';

describe('settings', () => {
  it('has the documented defaults', () => {
    expect(loadConfig(ingestConfigSchema, {})).toMatchObject({
      MQTT_URL: 'mqtt://localhost:1883',
      MQTT_CLIENT_ID: 'ingest-0',
      MQTT_CONNECTIONS: 64,
      KAFKA_BROKERS: ['localhost:9092'],
      HTTP_PORT: 4001,
      LOG_LEVEL: 'info',
    });
  });

  it('names every wrong setting without showing its value', () => {
    const load = () => loadConfig(writerConfigSchema, { DATABASE_URL: 'secret', WRITER_BATCH_SIZE: '0' });
    expect(load).toThrow(ConfigError);
    expect(load).toThrow(/DATABASE_URL[\s\S]*WRITER_BATCH_SIZE/);
    expect(load).not.toThrow(/secret/);
  });

  it('treats an empty password as unset', () => {
    expect(loadConfig(ingestConfigSchema, { MQTT_PASSWORD: '' }).MQTT_PASSWORD).toBeUndefined();
  });
});

describe('retry', () => {
  const options = { initialMs: 1, maxMs: 4, onRetry: () => undefined };

  it('doubles the delay up to the maximum', () => {
    const limits = { initialMs: 100, maxMs: 1_000 };
    expect([1, 2, 3, 10].map((attempt) => backoffDelay(attempt, limits, 1))).toEqual([100, 200, 400, 1_000]);
    expect(backoffDelay(1, limits, 0)).toBe(50);
  });

  it('repeats until the operation succeeds', async () => {
    const operation = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue('yes');
    await expect(retry(operation, { ...options, signal: new AbortController().signal })).resolves.toBe('yes');
  });

  it('gives up when the budget is used up, with the last error as cause', async () => {
    const cause = new Error('still down');
    const attempt = retry(() => Promise.reject(cause), {
      ...options,
      budgetMs: 15,
      signal: new AbortController().signal,
    });
    await expect(attempt).rejects.toMatchObject({ name: 'RetryAbandonedError', cause });
  });

  it('makes the first attempt even if the signal has fired already, but no second one', async () => {
    const signal = AbortSignal.abort();
    await expect(retry(() => Promise.resolve('done'), { ...options, signal })).resolves.toBe('done');
    const operation = vi.fn().mockRejectedValue(new Error('no'));
    await expect(retry(operation, { ...options, signal })).rejects.toBeInstanceOf(RetryAbandonedError);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('stops waiting when the signal fires', async () => {
    const controller = new AbortController();
    const attempt = retry(() => Promise.reject(new Error('no')), {
      initialMs: 60_000,
      maxMs: 60_000,
      signal: controller.signal,
      onRetry: () => controller.abort(),
    });
    await expect(attempt).rejects.toBeInstanceOf(RetryAbandonedError);
  });
});

describe('SingleFlightCache', () => {
  it('shares one load, keeps the value for its lifetime and forgets failures', async () => {
    let now = 0;
    const load = vi.fn<() => Promise<number>>().mockRejectedValueOnce(new Error('down')).mockResolvedValue(1);
    const cache = new SingleFlightCache(100, load, () => now);
    await expect(cache.get()).rejects.toThrow('down');
    await Promise.all([cache.get(), cache.get()]);
    expect(load).toHaveBeenCalledTimes(2);
    now = 100;
    await cache.get();
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe('partitionPositions', () => {
  it('starts at the oldest message without a commit or after retention has overtaken it', () => {
    const watermarks = [
      { partition: 0, low: 0, high: 10 },
      { partition: 1, low: 5, high: 10 },
      { partition: 2, low: 5, high: 10 },
      { partition: 3, low: 0, high: 10 },
    ];
    const committed = [
      { partition: 0, offset: 7 },
      { partition: 1, offset: -1001 },
      { partition: 2, offset: 3 },
      { partition: 3, offset: null },
    ];
    expect(partitionPositions(watermarks, committed).map(lagOf)).toEqual([3, 5, 5, 10]);
  });
});

describe('migrations', () => {
  it('are numbered without gaps and only run once', () => {
    expect(MIGRATIONS.map(({ id }) => id)).toEqual(MIGRATIONS.map((_, index) => index + 1));
    expect(pendingMigrations(MIGRATIONS, new Set([1])).map(({ id }) => id)).toEqual([2, 3]);
  });
});

describe('HealthRegistry', () => {
  const create = () => new HealthRegistry(createLogger('test', 'silent'));

  it('reports the failing dependency, and a shutdown', async () => {
    const health = create();
    health.add('kafka', () => undefined);
    expect(await health.report()).toEqual({ status: 'ready', checks: { kafka: 'ok' } });
    health.add('database', () => Promise.reject(new Error('refused')));
    expect(await health.report()).toMatchObject({ status: 'unavailable', checks: { database: 'refused' } });
    health.beginShutdown();
    expect((await health.report()).checks.process).toBe('shutting down');
  });

  it('is only degraded without an optional dependency, and does not wait long for it', async () => {
    const health = create();
    health.add('database', () => undefined);
    health.add('kafka', () => new Promise(() => undefined), { required: false });
    const started = performance.now();
    expect(await health.report()).toMatchObject({ status: 'degraded', checks: { database: 'ok' } });
    expect(performance.now() - started).toBeLessThan(900);
    health.beginShutdown();
    expect((await health.report()).status).toBe('unavailable');
  });
});

describe('hourRanges', () => {
  it('rounds to full hours and joins neighbours', () => {
    const times = ['10:59:59.999', '03:10:00.000', '11:00:00.000', '10:00:00.000'];
    const ranges = hourRanges(times.map((time) => Date.parse(`2026-12-01T${time}Z`)));
    expect(ranges.map(({ from, to }) => `${from.toISOString()} ${to.toISOString()}`)).toEqual([
      '2026-12-01T03:00:00.000Z 2026-12-01T04:00:00.000Z',
      '2026-12-01T10:00:00.000Z 2026-12-01T12:00:00.000Z',
    ]);
  });
});

describe('command line', () => {
  it('lists all commands', () => {
    for (const name of ['ingest', 'writer', 'api', 'migrate', 'replay-dlq']) expect(usage()).toContain(name);
  });

  it('parses the replay options and refuses wrong ones', () => {
    expect(parseReplayOptions(['--dry-run', '--reason=invalid_json'])).toEqual({
      dryRun: true,
      reason: 'invalid_json',
      fromBeginning: false,
    });
    expect(() => parseReplayOptions(['--reason=bad'])).toThrow(/Unknown reason/);
    expect(() => parseReplayOptions(['--nope'])).toThrow(/--nope/);
  });
});

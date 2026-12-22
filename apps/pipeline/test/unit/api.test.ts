import { EventEmitter } from 'node:events';
import { NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toProblem } from '../../src/api/problem.filter.js';
import { anomaliesQuery, devicesQuery, fleetPowerQuery, seriesQuery } from '../../src/api/queries.js';
import {
  anomaliesQuerySchema,
  chooseResolution,
  readingsQuerySchema,
  resolveRange,
} from '../../src/api/schemas.js';
import { MAX_QUEUED_FRAMES, StreamClient } from '../../src/api/stream/stream-client.js';
import { READINGS_INTERVAL_MS, StreamHub } from '../../src/api/stream/stream-hub.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const range = (hours: number) => ({ from: new Date(NOW.getTime() - hours * 3_600_000), to: NOW });

describe('requests', () => {
  it('defaults to the last hour', () => {
    expect(resolveRange({}, NOW)).toEqual(range(1));
    expect(resolveRange({ to: '2026-12-01T10:00:00Z' }, NOW).from.toISOString()).toBe(
      '2026-12-01T09:00:00.000Z',
    );
  });

  it.each([
    [0.5, 'raw'],
    [0.51, '1m'],
    [24, '1m'],
    [24.1, '1h'],
  ])('picks a resolution for %s hours: %s', (hours, resolution) => {
    expect(chooseResolution(range(hours))).toBe(resolution);
  });

  it('refuses unknown metrics and limits out of range', () => {
    expect(readingsQuerySchema.safeParse({ metric: 'volts' }).success).toBe(false);
    expect(anomaliesQuerySchema.safeParse({ limit: '501' }).success).toBe(false);
    expect(anomaliesQuerySchema.parse({}).limit).toBe(50);
  });
});

describe('queries', () => {
  it('numbers the parameters of the filters that are set', () => {
    expect(devicesQuery({}).text).not.toContain('WHERE d.site_id');
    const both = devicesQuery({ siteId: 'berlin', type: 'heat_pump' });
    expect(both.text).toContain('d.site_id = $1 AND d.type = $2');
    expect(both.values).toEqual(['berlin', 'heat_pump']);
    const anomalies = anomaliesQuery({ kind: 'spike', limit: 5 });
    expect(anomalies.text).toMatch(/kind = \$1 .*LIMIT \$2/s);
    expect(anomalies.values).toEqual(['spike', 5]);
  });

  it('never puts a value into the text', () => {
    expect(devicesQuery({ siteId: "x'; DROP TABLE" }).text).not.toContain('DROP');
  });

  it('reads aggregates, and raw data only on request', () => {
    expect(seriesQuery('a', 'voltage_v', 'raw', range(1)).text).toMatch(/FROM readings\s/);
    expect(seriesQuery('a', 'voltage_v', '1h', range(1)).text).toContain('FROM readings_1h');
    expect(fleetPowerQuery('1m', range(1), undefined).values).toHaveLength(3);
    expect(fleetPowerQuery('1m', range(1), 'berlin').values.at(-1)).toBe('berlin');
  });
});

describe('problems', () => {
  it('hides internal errors and names outages', () => {
    expect(toProblem(new NotFoundException('gone'), '/x')).toMatchObject({ status: 404, detail: 'gone' });
    expect(toProblem(new Error('relation "secret" does not exist'), '/x').detail).not.toContain('secret');
    const refused = Object.assign(new Error('connect'), { code: 'ECONNREFUSED' });
    expect(toProblem(refused, '/x')).toMatchObject({ status: 503, title: 'Service Unavailable' });
  });
});

class FakeSocket extends EventEmitter {
  readonly written: string[] = [];
  full = false;
  write(frame: string): boolean {
    this.written.push(frame);
    return !this.full;
  }
  end(): this {
    return this;
  }
}

const socket = () => new FakeSocket() as FakeSocket & ConstructorParameters<typeof StreamClient>[0];

describe('StreamClient', () => {
  it('keeps a bounded queue for a slow reader and drops the oldest frames', () => {
    const output = socket();
    const client = new StreamClient(output);
    output.full = true;
    client.send('first');
    for (let index = 0; index < 100; index += 1) client.send(`frame ${index}`);
    expect(output.written).toEqual(['first']);

    output.full = false;
    output.emit('drain');
    expect(output.written).toHaveLength(1 + MAX_QUEUED_FRAMES);
    expect(output.written.at(-1)).toBe('frame 99');
  });
});

describe('StreamHub', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('collects readings into one event per interval', async () => {
    const hub = new StreamHub(
      () => Promise.reject(new Error('down')),
      () => undefined,
    );
    const output = socket();
    hub.start();
    const remove = hub.add(output);
    hub.pushReadings([{ id: '1' }, { id: '2' }] as never);
    hub.pushReadings([{ id: '3' }] as never);
    await vi.advanceTimersByTimeAsync(READINGS_INTERVAL_MS * 3);
    const frames = output.written.filter((frame) => frame.startsWith('event: readings'));
    expect(frames).toEqual(['event: readings\ndata: [{"id":"1"},{"id":"2"},{"id":"3"}]\n\n']);

    remove();
    expect(hub.clientCount).toBe(0);
    hub.stop();
  });
});

import { anomalyEventSchema, readingEventSchema } from '@etp/contracts';
import type { AnomalyEvent, ReadingEvent } from '@etp/contracts';
import { describe, expect, it } from 'vitest';
import { parseRecords } from '../../src/kafka/parse-records.js';
import { insertAnomalies } from '../../src/writer/anomaly-statements.js';
import { latencies, p95, toReadingsBatch } from '../../src/writer/readings-batch.js';
import { insertReadings } from '../../src/writer/readings-statements.js';

function event(deviceId: string, ts: string, overrides: Partial<ReadingEvent> = {}): ReadingEvent {
  return {
    v: 1,
    id: `${deviceId}@${ts}`,
    siteId: 'berlin',
    deviceId,
    type: 'smart_meter',
    source: 'json',
    seq: 1,
    ts,
    receivedAt: ts,
    metrics: { voltage_v: 230, active_power_w: 100 },
    ...overrides,
  };
}

const T1 = '2026-12-01T12:00:01.000Z';
const T2 = '2026-12-01T12:00:02.000Z';

describe('toReadingsBatch', () => {
  it('drops repeated values but still counts them', () => {
    const batch = toReadingsBatch([event('a', T1), event('a', T1), event('a', T2)]);
    expect(batch.received).toBe(6);
    expect(batch.readings).toHaveLength(4);
  });

  it('sorts all rows by key, whatever the order of arrival', () => {
    const batch = toReadingsBatch([event('b', T2), event('a', T2), event('b', T1)]);
    const keys = batch.readings.map((row) => `${row.deviceId} ${row.metric} ${row.time}`);
    expect(keys).toEqual(keys.toSorted());
    expect(batch.devices.map((row) => row.deviceId)).toEqual(['a', 'b']);
  });

  it('keeps the newest value and the widest first/last seen range when data is late', () => {
    const late = event('a', T1, { siteId: 'old', metrics: { voltage_v: 1 } });
    const batch = toReadingsBatch([event('a', T2, { metrics: { voltage_v: 2 } }), late]);
    expect(batch.latest).toMatchObject([{ value: 2, time: T2 }]);
    expect(batch.devices).toMatchObject([{ siteId: 'berlin', firstSeen: T1, lastSeen: T2 }]);
  });

  it('leaves readings that the device sent late out of the latency', () => {
    const late = event('a', T1, { receivedAt: '2026-12-01T12:01:01.001Z' });
    expect(toReadingsBatch([late, event('a', T2)]).punctual).toEqual([Date.parse(T2)]);
  });
});

describe('latency', () => {
  it('counts a device clock that runs ahead as zero', () => {
    expect(latencies([1_000, 3_000], 2_000)).toEqual([1_000, 0]);
  });

  it('uses the nearest rank for the p95', () => {
    expect(p95(Array.from({ length: 100 }, (_, index) => index + 1))).toBe(95);
    expect(p95([])).toBeNull();
  });
});

describe('statements', () => {
  it('passes one array per column', () => {
    const { values } = insertReadings(toReadingsBatch([event('a', T1)]).readings);
    expect(values).toEqual([
      ['a', 'a'],
      ['active_power_w', 'voltage_v'],
      [T1, T1],
      [100, 230],
      [T1, T1],
    ]);
  });

  it('removes characters from anomaly messages that PostgreSQL cannot store', () => {
    const anomaly = { id: '1', message: 'a\0b' } as AnomalyEvent;
    expect(insertAnomalies([anomaly]).values).toContainEqual(['ab']);
  });
});

describe('parseRecords', () => {
  const now = new Date(T2);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value));

  it('separates events from dead letters and keeps the payload untouched', () => {
    const impossible = encode(event('a', '2026-02-30T00:00:00.000Z'));
    const values = [encode(event('a', T1)), Buffer.from('nope'), null, impossible];
    const { accepted, rejected } = parseRecords(readingEventSchema, 'topic', values, now);
    expect(accepted).toHaveLength(1);
    expect(rejected.map(({ reason }) => reason)).toEqual([
      'invalid_json',
      'invalid_json',
      'schema_violation',
    ]);
    expect(rejected[2]).toMatchObject({
      source: { system: 'kafka', topic: 'topic' },
      payloadBase64: impossible.toString('base64'),
      failedAt: T2,
    });
  });

  it('works for anomalies too', () => {
    expect(parseRecords(anomalyEventSchema, 'topic', [encode({ v: 1 })], now).rejected).toHaveLength(1);
  });
});

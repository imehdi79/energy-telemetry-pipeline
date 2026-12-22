import { describe, expect, it } from 'vitest';
import {
  DEVICE_METRICS,
  deviceMessageSchema,
  METRIC_NAMES,
  METRICS,
  mqttTopic,
  onlineWithinMs,
  parseMqttTopic,
  readingEventSchema,
  readingId,
} from '../src/index.js';

const message = {
  v: 1,
  deviceId: 'inv-01',
  type: 'solar_inverter',
  seq: 7,
  ts: '2026-12-20T11:00:00Z',
  metrics: { pv_power_w: 4200 },
};

describe('MQTT topics', () => {
  it('round-trips', () => {
    expect(parseMqttTopic(mqttTopic('ulm', 'inv-01', 'readings'))).toEqual({
      siteId: 'ulm',
      senderId: 'inv-01',
      channel: 'readings',
    });
  });

  it.each([
    'telemetry/v2/ulm/inv-01/readings',
    'telemetry/v1/ulm/inv-01',
    'telemetry/v1/ulm/inv-01/readings/x',
    'telemetry/v1/u l m/inv-01/readings',
    'telemetry/v1/ulm/inv-01/other',
  ])('refuses %s', (topic) => expect(parseMqttTopic(topic)).toBeUndefined());
});

describe('device messages', () => {
  it('accepts a valid message', () => expect(deviceMessageSchema.safeParse(message).success).toBe(true));

  it.each([
    ['a metric of another device type', { metrics: { humidity_pct: 40 } }],
    ['an unknown metric', { metrics: { foo: 1 } }],
    ['an impossible value', { metrics: { pv_power_w: -5 } }],
    ['no metrics', { metrics: {} }],
    ['a timestamp without an offset', { ts: '2026-12-20T11:00:00' }],
    ['another version', { v: 2 }],
  ])('refuses %s', (_name, patch) => {
    expect(deviceMessageSchema.safeParse({ ...message, ...patch }).success).toBe(false);
  });
});

describe('reading events', () => {
  const ts = '2026-12-20T11:00:00.000Z';
  const event = {
    ...message,
    ts,
    id: readingId('inv-01', ts),
    siteId: 'ulm',
    source: 'json',
    receivedAt: ts,
  };

  it('needs UTC timestamps with milliseconds', () => {
    expect(readingEventSchema.safeParse(event).success).toBe(true);
    expect(readingEventSchema.safeParse({ ...event, ts: '2026-12-20T12:00:00+01:00' }).success).toBe(false);
  });
});

it('gives radio sensors more time than wired devices before they count as offline', () => {
  expect(onlineWithinMs('json')).toBe(120_000);
  expect(onlineWithinMs('enocean')).toBe(3_600_000);
});

describe('metric catalogue', () => {
  it('uses every metric in exactly one device type and has sane ranges', () => {
    expect(Object.values(DEVICE_METRICS).flat().sort()).toEqual([...METRIC_NAMES].sort());
    for (const name of METRIC_NAMES) expect(METRICS[name].min).toBeLessThan(METRICS[name].max);
  });
});

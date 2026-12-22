import { readingEventSchema } from '@etp/contracts';
import { encodeTelegram } from '@etp/devices';
import { describe, expect, it } from 'vitest';
import { validateMessage } from '../../src/ingest/validate-message.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const TOPIC = 'telemetry/v1/berlin/meter-1/readings';
const GATEWAY_TOPIC = 'telemetry/v1/berlin/gw-1/enocean';

const message = {
  v: 1,
  deviceId: 'meter-1',
  type: 'smart_meter',
  seq: 7,
  ts: '2026-12-01T12:59:58.5+01:00',
  metrics: { active_power_w: -420.5, voltage_v: 231 },
};
const telegram = {
  v: 1,
  gatewayId: 'gw-1',
  eep: 'A5-04-01',
  receivedAt: '2026-12-01T11:59:59.000Z',
  telegram: encodeTelegram({
    eep: 'A5-04-01',
    senderId: '0181a3f2',
    metrics: { temperature_c: 21, humidity_pct: 40 },
  }),
};

const validate = (topic: string, body: unknown, now = NOW) =>
  validateMessage(topic, Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), now);

describe('validateMessage', () => {
  it('normalises the timestamp to UTC milliseconds and derives the id from it', () => {
    const result = validate(TOPIC, message);
    expect(result).toMatchObject({
      ok: true,
      event: {
        id: 'meter-1@2026-12-01T11:59:58.500Z',
        siteId: 'berlin',
        ts: '2026-12-01T11:59:58.500Z',
        receivedAt: '2026-12-01T12:00:00.000Z',
        source: 'json',
        seq: 7,
        metrics: message.metrics,
      },
    });
  });

  it('gives the same instant the same id, whatever its notation', () => {
    const ids = ['2026-12-01T11:59:58.500Z', '2026-12-01T12:59:58.50+01:00'].map((ts) => {
      const result = validate(TOPIC, { ...message, ts });
      return result.ok && result.event.id;
    });
    expect(ids[0]).toBe(ids[1]);
  });

  it('decodes an EnOcean telegram into the same kind of event', () => {
    const result = validate(GATEWAY_TOPIC, telegram);
    if (!result.ok) throw new Error(result.deadLetter.detail);
    expect(readingEventSchema.safeParse(result.event).success).toBe(true);
    expect(result.event).toMatchObject({
      deviceId: 'eo-0181a3f2',
      type: 'environment_sensor',
      source: 'enocean',
      seq: null,
      ts: '2026-12-01T11:59:59.000Z',
    });
    expect(result.event.metrics.temperature_c).toBeCloseTo(21, 0);
  });

  it.each([
    ['invalid_topic', 'telemetry/v1/a b/meter-1/readings', message],
    ['invalid_json', TOPIC, '{"v":1,'],
    ['schema_violation', TOPIC, { ...message, v: 2 }],
    ['schema_violation', TOPIC, { ...message, metrics: { voltage_v: 5_000 } }],
    ['schema_violation', TOPIC, { ...message, metrics: { pv_power_w: 1 } }],
    ['schema_violation', TOPIC, { ...message, metrics: {} }],
    ['device_mismatch', TOPIC, { ...message, deviceId: 'meter-2' }],
    ['device_mismatch', GATEWAY_TOPIC, { ...telegram, gatewayId: 'gw-2' }],
    ['invalid_telegram', GATEWAY_TOPIC, { ...telegram, telegram: 'ffff' }],
    ['timestamp_out_of_range', TOPIC, { ...message, ts: '2026-12-01T12:05:00.001Z' }],
    ['timestamp_out_of_range', TOPIC, { ...message, ts: '2026-11-24T11:59:59.999Z' }],
  ])('refuses with %s: %s', (reason, topic, body) => {
    const result = validate(topic, body);
    expect(result).toMatchObject({ ok: false, reason });
    if (result.ok) return;
    const raw = Buffer.from(result.deadLetter.payloadBase64, 'base64').toString();
    expect(raw).toBe(typeof body === 'string' ? body : JSON.stringify(body));
    expect(result.deadLetter).toMatchObject({
      reason,
      source: { system: 'mqtt', topic },
      failedAt: NOW.toISOString(),
    });
    expect(result.deadLetter.detail).not.toBe('');
  });

  it.each(['2026-12-01T12:05:00.000Z', '2026-11-24T12:00:00.000Z'])('accepts the limit %s', (ts) => {
    expect(validate(TOPIC, { ...message, ts }).ok).toBe(true);
  });
});

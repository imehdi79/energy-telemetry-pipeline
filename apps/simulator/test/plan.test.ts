import { deviceMessageSchema, enoceanMessageSchema, parseMqttTopic } from '@etp/contracts';
import { decodeTelegram } from '@etp/devices';
import { describe, expect, it } from 'vitest';
import { planBurst } from '../src/burst/plan.js';
import type { BurstOptions } from '../src/burst/plan.js';

const options: BurstOptions = {
  runId: 'test',
  messages: 5_000,
  duplicates: 0.02,
  malformed: 0.01,
  sites: 3,
  devicesPerSite: 11,
  seed: 1,
  fromMs: Date.parse('2026-10-05T10:00:00Z'),
  toMs: Date.parse('2026-10-05T11:00:00Z'),
};

describe('planBurst', () => {
  const plan = planBurst(options);
  const { manifest, messages, readings } = plan;

  it('counts exactly what it sends', () => {
    const count = (kind: string) => messages.filter((m) => m.kind === kind).length;
    expect(count('normal')).toBe(5_000);
    expect(count('duplicate')).toBe(100);
    expect(count('malformed')).toBe(50);
    expect(manifest).toMatchObject({
      published: 5_150,
      accepted: 5_100,
      uniqueMessages: 5_000,
      duplicateMessages: 100,
    });
    expect(Object.values(manifest.deadLetters).reduce((a, b) => a + b, 0)).toBe(50);
  });

  it('expects every row once', () => {
    const keys = readings.flatMap(({ deviceId, ts, metrics }) =>
      Object.keys(metrics).map((metric) => `${deviceId}/${metric}/${ts}`),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(manifest.expectedRows).toBe(keys.length);
  });

  it('is the same again for the same options', () => {
    expect(planBurst(manifest.options)).toEqual(plan);
  });

  it('uses every reason for a dead letter, on topics of this run', () => {
    expect(Object.keys(manifest.deadLetters).sort()).toEqual([
      'device_mismatch',
      'invalid_json',
      'invalid_telegram',
      'invalid_topic',
      'schema_violation',
      'timestamp_out_of_range',
    ]);
    expect(messages.every((m) => m.topic.startsWith('telemetry/v1/run-test-'))).toBe(true);
  });

  it('repeats a message byte for byte, after the original', () => {
    for (const [index, message] of messages.entries()) {
      if (message.kind !== 'duplicate') continue;
      const original = messages.findIndex((m) => m.payload === message.payload && m.topic === message.topic);
      expect(original).toBeLessThan(index);
      expect(messages[original]!.kind).toBe('normal');
    }
  });

  it('sends valid messages as such, and nothing valid as malformed', () => {
    for (const { kind, topic, payload } of messages) {
      expect(isAcceptable(topic, payload), `${kind} ${payload}`).toBe(kind !== 'malformed');
    }
  });

  it('never sends the same malformed message twice, so that they can be counted', () => {
    const malformed = messages.filter((m) => m.kind === 'malformed');
    expect(new Set(malformed.map((m) => m.topic + m.payload)).size).toBe(malformed.length);
  });

  it('refuses a time span that is too short for distinct timestamps', () => {
    expect(() => planBurst({ ...options, toMs: options.fromMs + 10 })).toThrow(/distinct timestamps/);
  });
});

/** The rules of the architecture document, written down once more without the pipeline's code. */
function isAcceptable(topic: string, payload: string): boolean {
  const parsed = parseMqttTopic(topic);
  if (!parsed) return false;
  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch {
    return false;
  }
  const inTime = (ts: string) => Date.parse(ts) >= options.fromMs - 7 * 86_400_000;
  if (parsed.channel === 'enocean') {
    const message = enoceanMessageSchema.safeParse(json);
    return message.success && decodeTelegram(message.data.telegram, message.data.eep).ok;
  }
  const message = deviceMessageSchema.safeParse(json);
  return message.success && message.data.deviceId === parsed.senderId && inTime(message.data.ts);
}

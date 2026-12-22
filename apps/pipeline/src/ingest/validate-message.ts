import {
  deviceMessageSchema,
  enoceanMessageSchema,
  parseMqttTopic,
  readingEventSchema,
  readingId,
} from '@etp/contracts';
import type { DeadLetter, DlqReason, MqttChannel, ReadingEvent } from '@etp/contracts';
import { decodeTelegram, enoceanDeviceId } from '@etp/devices';
import type { z } from 'zod';
import { describeIssues } from '../common/errors.js';
import { createDeadLetter } from '../kafka/dead-letter.js';

export const MAX_FUTURE_MS = 5 * 60 * 1_000;
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;

export type ValidationResult =
  { ok: true; event: ReadingEvent } | { ok: false; reason: DlqReason; deadLetter: DeadLetter };

interface Origin {
  siteId: string;
  senderId: string;
  now: Date;
}

type Reading = Pick<ReadingEvent, 'deviceId' | 'type' | 'source' | 'seq' | 'metrics'> & { ts: string };

/** Ends the validation of one message. It never leaves this file. */
class Rejection extends Error {
  constructor(
    readonly reason: DlqReason,
    detail: string,
  ) {
    super(detail);
  }
}

const READERS: Record<MqttChannel, (body: unknown, origin: Origin) => Reading> = {
  readings: readDeviceMessage,
  enocean: readTelegram,
};

/** Decides what becomes of one MQTT message. Depends on nothing but its arguments, so a replay can use it. */
export function validateMessage(topic: string, payload: Buffer, now: Date): ValidationResult {
  try {
    return { ok: true, event: toEvent(topic, payload, now) };
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    const { reason, message } = error;
    const source = { system: 'mqtt' as const, topic };
    return {
      ok: false,
      reason,
      deadLetter: createDeadLetter({ reason, detail: message, source, payload, now }),
    };
  }
}

function toEvent(topic: string, payload: Buffer, now: Date): ReadingEvent {
  const address = parseMqttTopic(topic);
  if (!address) throw new Rejection('invalid_topic', 'topic is not telemetry/v1/{site}/{sender}/{channel}');

  const reading = READERS[address.channel](parseJson(payload), { ...address, now });
  const ts = new Date(reading.ts);
  assertPlausibleTime(ts, now);

  const normalised = ts.toISOString();
  // Checked once more as a whole: a decoded telegram has not been held against the metric limits yet.
  return parse(readingEventSchema, {
    v: 1,
    id: readingId(reading.deviceId, normalised),
    siteId: address.siteId,
    ...reading,
    ts: normalised,
    receivedAt: now.toISOString(),
  }) as ReadingEvent;
}

function readDeviceMessage(body: unknown, { senderId }: Origin): Reading {
  const message = parse(deviceMessageSchema, body);
  assertSender('deviceId', message.deviceId, senderId);
  const { deviceId, type, seq, ts, metrics } = message;
  return { deviceId, type, source: 'json', seq, ts, metrics };
}

function readTelegram(body: unknown, { senderId }: Origin): Reading {
  const message = parse(enoceanMessageSchema, body);
  assertSender('gatewayId', message.gatewayId, senderId);
  const telegram = decodeTelegram(message.telegram, message.eep);
  if (!telegram.ok) throw new Rejection('invalid_telegram', telegram.error);
  return {
    deviceId: enoceanDeviceId(telegram.senderId),
    type: telegram.type,
    source: 'enocean',
    seq: null,
    ts: message.receivedAt,
    metrics: telegram.metrics,
  };
}

function parseJson(payload: Buffer): unknown {
  try {
    return JSON.parse(payload.toString('utf8'));
  } catch (error) {
    throw new Rejection('invalid_json', (error as SyntaxError).message);
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Rejection('schema_violation', describeIssues(result.error));
  return result.data;
}

function assertSender(field: string, inPayload: string, inTopic: string): void {
  if (inPayload === inTopic) return;
  throw new Rejection('device_mismatch', `${field} is ${inPayload}, but the topic says ${inTopic}`);
}

function assertPlausibleTime(ts: Date, now: Date): void {
  const age = now.getTime() - ts.getTime();
  if (age >= -MAX_FUTURE_MS && age <= MAX_AGE_MS) return;
  throw new Rejection(
    'timestamp_out_of_range',
    `${ts.toISOString()} is ${age < 0 ? 'more than 5 minutes ahead of' : 'more than 7 days behind'} ${now.toISOString()}`,
  );
}

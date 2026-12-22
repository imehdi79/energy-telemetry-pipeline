import {
  deviceMessageSchema,
  enoceanMessageSchema,
  parseMqttTopic,
  readingId,
  type DeviceMessage,
  type DlqReason,
  type ReadingEvent,
} from '@etp/contracts';
import { decodeTelegram, enoceanDeviceId } from '@etp/devices';

export interface WireMessage {
  topic: string;
  payload: string;
}

export type Verdict = { ok: true; event: ReadingEvent } | { ok: false; reason: DlqReason };

const refuse = (reason: DlqReason): Verdict => ({ ok: false, reason });

/** The checks of the ingest service, in the browser: parse, validate, decode the radio telegram. */
export function parseMessage({ topic, payload }: WireMessage, receivedAt: string): Verdict {
  const address = parseMqttTopic(topic);
  if (!address) return refuse('invalid_topic');
  let body: unknown;
  try {
    body = JSON.parse(payload);
  } catch {
    return refuse('invalid_json');
  }
  return address.channel === 'readings'
    ? parseReadings(body, address, receivedAt)
    : parseEnocean(body, address, receivedAt);
}

interface Address {
  siteId: string;
  senderId: string;
}

type Reading = Pick<ReadingEvent, 'deviceId' | 'type' | 'source' | 'seq' | 'metrics'>;

function accept(siteId: string, time: string, receivedAt: string, reading: Reading): Verdict {
  const ts = new Date(time).toISOString();
  return {
    ok: true,
    event: { v: 1, id: readingId(reading.deviceId, ts), siteId, ts, receivedAt, ...reading },
  };
}

function parseReadings(body: unknown, { siteId, senderId }: Address, receivedAt: string): Verdict {
  const parsed = deviceMessageSchema.safeParse(body);
  if (!parsed.success) return refuse('schema_violation');
  const { deviceId, type, seq, ts, metrics } = parsed.data as DeviceMessage;
  if (deviceId !== senderId) return refuse('device_mismatch');
  return accept(siteId, ts, receivedAt, { deviceId, type, source: 'json', seq, metrics });
}

function parseEnocean(body: unknown, { siteId, senderId }: Address, receivedAt: string): Verdict {
  const parsed = enoceanMessageSchema.safeParse(body);
  if (!parsed.success) return refuse('schema_violation');
  if (parsed.data.gatewayId !== senderId) return refuse('device_mismatch');
  const decoded = decodeTelegram(parsed.data.telegram, parsed.data.eep);
  if (!decoded.ok) return refuse('invalid_telegram');
  return accept(siteId, parsed.data.receivedAt, receivedAt, {
    deviceId: enoceanDeviceId(decoded.senderId),
    type: decoded.type,
    source: 'enocean',
    seq: null,
    metrics: decoded.metrics,
  });
}

/** Breaks a message the way a bad connection does: a cut-off JSON text or a flipped digit in a telegram. */
export function corrupt({ topic, payload }: WireMessage): WireMessage {
  if (!topic.endsWith('/enocean')) return { topic, payload: payload.slice(0, -12) };
  const flipped = payload.replace(/([0-9a-f])([0-9a-f]{2}")\}$/i, (_match, digit: string, rest: string) => {
    return `${digit === '0' ? '1' : '0'}${rest}}`;
  });
  return { topic, payload: flipped };
}

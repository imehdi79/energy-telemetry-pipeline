import { mqttTopic } from '@etp/contracts';
import type { DlqReason } from '@etp/contracts';
import type { FleetMessage } from '@etp/devices';

export interface Publication {
  topic: string;
  payload: string;
}

export interface BadPublication extends Publication {
  /** The reason with which `ingest` has to refuse it. */
  reason: DlqReason;
}

interface Fault {
  reason: DlqReason;
  /** Which kind of message can be broken in this way. */
  kind: FleetMessage['kind'];
  corrupt(message: FleetMessage): Publication;
}

type JsonMessage = Extract<FleetMessage, { kind: 'json' }>['message'];
type RadioMessage = Extract<FleetMessage, { kind: 'enocean' }>['message'];

export function toPublication({ topic, message }: FleetMessage): Publication {
  return { topic, payload: JSON.stringify(message) };
}

const DAY_MS = 86_400_000;

function jsonFault(reason: DlqReason, change: (message: JsonMessage) => unknown): Fault {
  return {
    reason,
    kind: 'json',
    corrupt: ({ topic, message }) => ({
      topic,
      payload: JSON.stringify(change(message as JsonMessage)),
    }),
  };
}

function damageChecksum(telegram: string): string {
  const last = Number.parseInt(telegram.slice(-2), 16) ^ 0xff;
  return telegram.slice(0, -2) + last.toString(16).padStart(2, '0');
}

export const FAULTS = {
  cutOffJson: {
    reason: 'invalid_json',
    kind: 'json',
    corrupt: (message) => {
      const { topic, payload } = toPublication(message);
      // The closing braces are missing; the timestamp stays, so no two of these are alike.
      return { topic, payload: payload.slice(0, -2) };
    },
  },
  missingType: jsonFault('schema_violation', ({ type: _type, ...rest }) => rest),
  textInsteadOfNumber: jsonFault('schema_violation', ({ metrics, ...rest }) => ({
    ...rest,
    metrics: Object.fromEntries(Object.entries(metrics).map(([name, value]) => [name, String(value)])),
  })),
  impossibleValue: jsonFault('schema_violation', ({ metrics, ...rest }) => ({
    ...rest,
    metrics: Object.fromEntries(Object.keys(metrics).map((name) => [name, 1e12])),
  })),
  foreignDevice: jsonFault('device_mismatch', ({ deviceId, ...rest }) => ({
    ...rest,
    deviceId: `${deviceId.slice(0, 50)}-other`,
  })),
  clockReset: jsonFault('timestamp_out_of_range', ({ ts, ...rest }) => ({
    ...rest,
    ts: new Date(Date.parse(ts) - 400 * DAY_MS).toISOString(),
  })),
  brokenChecksum: {
    reason: 'invalid_telegram',
    kind: 'enocean',
    corrupt: ({ topic, message }) => {
      const { telegram, ...rest } = message as RadioMessage;
      return { topic, payload: JSON.stringify({ ...rest, telegram: damageChecksum(telegram) }) };
    },
  },
  badTopic: {
    reason: 'invalid_topic',
    kind: 'json',
    corrupt: (message) => ({
      // A dot is not allowed in an identifier, but the broker's wildcards still match it.
      topic: mqttTopic(`${message.siteId}.x`, message.deviceId, 'readings'),
      payload: toPublication(message).payload,
    }),
  },
} as const satisfies Record<string, Fault>;

const ALL: readonly Fault[] = Object.values(FAULTS);

/** Breaks a message in one of the ways its kind allows. `position` chooses the way. */
export function corrupt(message: FleetMessage, position: number): BadPublication {
  const faults = ALL.filter((fault) => fault.kind === message.kind);
  const fault = faults[position % faults.length]!;
  return { ...fault.corrupt(message), reason: fault.reason };
}

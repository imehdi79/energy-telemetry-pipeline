import { z } from 'zod';
import { DEVICE_METRICS, DEVICE_TYPES, isMetric, METRICS } from './metrics.js';
import type { DeviceType, Metric } from './metrics.js';

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const timestamp = z.iso.datetime({ offset: true });
/** Normalised to UTC with milliseconds, so the same instant is always the same string (and the same key). */
const utcTimestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(isRealInstant, 'not a real date');

/** The pattern alone would let `2026-02-30` or `2026-13-01` through, which the database then refuses. */
function isRealInstant(value: string): boolean {
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value;
}

type Values = Partial<Record<Metric, number>>;

function checkMetrics(
  value: { type: DeviceType; metrics: Record<string, number> },
  ctx: z.core.$RefinementCtx,
): void {
  const names = Object.keys(value.metrics);
  if (names.length === 0) ctx.addIssue({ code: 'custom', path: ['metrics'], message: 'no metrics' });
  for (const name of names) {
    if (!isMetric(name) || !DEVICE_METRICS[value.type].includes(name)) {
      ctx.addIssue({ code: 'custom', path: ['metrics', name], message: `not a metric of ${value.type}` });
      continue;
    }
    const { min, max } = METRICS[name];
    const reading = value.metrics[name]!;
    if (reading < min || reading > max) {
      ctx.addIssue({
        code: 'custom',
        path: ['metrics', name],
        message: `${reading} is outside ${min}..${max}`,
      });
    }
  }
}

/** What a device publishes on `telemetry/v1/{site}/{device}/readings`. */
export const deviceMessageSchema = z
  .object({
    v: z.literal(1),
    deviceId: identifier,
    type: z.enum(DEVICE_TYPES),
    seq: z.int().nonnegative(),
    ts: timestamp,
    metrics: z.record(z.string(), z.number()),
  })
  .superRefine(checkMetrics);
export type DeviceMessage = Omit<z.infer<typeof deviceMessageSchema>, 'metrics'> & { metrics: Values };

export const EEPS = ['A5-02-05', 'A5-04-01', 'A5-12-01', 'D5-00-01'] as const;
export type Eep = (typeof EEPS)[number];

/** What a gateway publishes on `telemetry/v1/{site}/{gateway}/enocean`: one ESP3 packet, hex encoded. */
export const enoceanMessageSchema = z.object({
  v: z.literal(1),
  gatewayId: identifier,
  /** Known to the gateway from teach-in; the telegram itself does not carry it. */
  eep: z.enum(EEPS),
  receivedAt: timestamp,
  telegram: z
    .string()
    .regex(/^(?:[0-9a-fA-F]{2})+$/)
    .max(1024),
});
export type EnoceanMessage = z.infer<typeof enoceanMessageSchema>;

/** The normalised event on `telemetry.readings.v1`. Key: deviceId, so one device keeps its order. */
export const readingEventSchema = z
  .object({
    v: z.literal(1),
    /** `${deviceId}@${ts}`. The same message always gets the same id, which is what makes retries safe. */
    id: z.string().min(1),
    siteId: identifier,
    deviceId: identifier,
    type: z.enum(DEVICE_TYPES),
    source: z.enum(['json', 'enocean']),
    seq: z.int().nonnegative().nullable(),
    ts: utcTimestamp,
    receivedAt: utcTimestamp,
    metrics: z.record(z.string(), z.number()),
  })
  .superRefine(checkMetrics);
export type ReadingEvent = Omit<z.infer<typeof readingEventSchema>, 'metrics'> & { metrics: Values };

export function readingId(deviceId: string, ts: string): string {
  return `${deviceId}@${ts}`;
}

export const DLQ_REASONS = [
  'invalid_topic',
  'invalid_json',
  'schema_violation',
  'device_mismatch',
  'invalid_telegram',
  'timestamp_out_of_range',
] as const;
export type DlqReason = (typeof DLQ_REASONS)[number];

/** On `telemetry.dlq.v1`: the untouched input plus why it was refused, so it can be fixed and replayed. */
export const deadLetterSchema = z.object({
  v: z.literal(1),
  reason: z.enum(DLQ_REASONS),
  detail: z.string(),
  source: z.object({ system: z.enum(['mqtt', 'kafka']), topic: z.string() }),
  payloadBase64: z.string(),
  failedAt: utcTimestamp,
});
export type DeadLetter = z.infer<typeof deadLetterSchema>;

export const ANOMALY_KINDS = ['spike', 'flatline', 'low_cop', 'grid_frequency'] as const;
export type AnomalyKind = (typeof ANOMALY_KINDS)[number];

/** On `telemetry.anomalies.v1`, produced by the Python detector. Key: deviceId. */
export const anomalyEventSchema = z.object({
  v: z.literal(1),
  /** UUIDv5 of device, metric, kind and timestamp: detecting twice stores once. */
  id: z.uuid(),
  siteId: identifier,
  deviceId: identifier,
  metric: z.string().refine(isMetric),
  kind: z.enum(ANOMALY_KINDS),
  severity: z.enum(['info', 'warning', 'critical']),
  ts: utcTimestamp,
  value: z.number(),
  expected: z.number().nullable(),
  score: z.number().nullable(),
  message: z.string(),
  detectedAt: utcTimestamp,
});
export type AnomalyEvent = Omit<z.infer<typeof anomalyEventSchema>, 'metric'> & { metric: Metric };

import { ANOMALY_KINDS, anomalyEventSchema, DEVICE_TYPES, METRIC_NAMES } from '@etp/contracts';
import type {
  DeviceDto,
  FleetPowerDto,
  Metric,
  PipelineStatusDto,
  Resolution,
  SeriesDto,
} from '@etp/contracts';
import { z } from 'zod';

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'letters, digits, - and _ only, at most 64');
const metric = z.enum(METRIC_NAMES as [Metric, ...Metric[]]);

const RANGE_FIELDS = {
  from: z.iso.datetime({ offset: true }).optional().describe('Start, included. One hour before `to`.'),
  to: z.iso.datetime({ offset: true }).optional().describe('End, excluded. Now.'),
};

export interface TimeRange {
  from: Date;
  to: Date;
}

export function resolveRange(query: { from?: string; to?: string }, now: Date): TimeRange {
  const to = query.to ? new Date(query.to) : now;
  return { from: query.from ? new Date(query.from) : new Date(to.getTime() - HOUR_MS), to };
}

/** Keeps a response at roughly ten thousand points. */
export const MAX_RANGE_MS: Record<Resolution, number> = {
  raw: 6 * HOUR_MS,
  '1m': 7 * DAY_MS,
  '1h': 366 * DAY_MS,
};

export function chooseResolution({ from, to }: TimeRange): Resolution {
  const length = to.getTime() - from.getTime();
  if (length <= HOUR_MS / 2) return 'raw';
  return length <= DAY_MS ? '1m' : '1h';
}

export const deviceParamsSchema = z.object({ id: identifier });
export type DeviceParams = z.infer<typeof deviceParamsSchema>;

export const devicesQuerySchema = z.object({
  siteId: identifier.optional(),
  type: z.enum(DEVICE_TYPES).optional(),
});
export type DevicesQuery = z.infer<typeof devicesQuerySchema>;

export const readingsQuerySchema = z.object({
  metric,
  ...RANGE_FIELDS,
  resolution: z.enum(['auto', 'raw', '1m', '1h']).default('auto'),
});
export type ReadingsQuery = z.infer<typeof readingsQuerySchema>;

export const fleetPowerQuerySchema = z.object({ ...RANGE_FIELDS, siteId: identifier.optional() });
export type FleetPowerQuery = z.infer<typeof fleetPowerQuerySchema>;

export const anomaliesQuerySchema = z.object({
  deviceId: identifier.optional(),
  kind: z.enum(ANOMALY_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});
export type AnomaliesQuery = z.infer<typeof anomaliesQuerySchema>;

/** The response schemas only document. The contracts keep them honest: a missing field does not compile. */
const instant = z.string().meta({ format: 'date-time' });
const count = z.number().meta({ type: 'integer' });

export const deviceSchema = z
  .object({
    deviceId: identifier,
    siteId: identifier,
    type: z.enum(DEVICE_TYPES),
    source: z.enum(['json', 'enocean']),
    firstSeen: instant,
    lastSeen: instant,
    online: z.boolean().describe('Seen within the last 2 minutes (json) or 60 minutes (enocean)'),
    latest: z.partialRecord(metric, z.object({ value: z.number(), ts: instant })),
  })
  .meta({ id: 'Device' }) satisfies z.ZodType<DeviceDto>;

export const seriesSchema = z
  .object({
    deviceId: identifier,
    metric,
    unit: z.string(),
    resolution: z.enum(['raw', '1m', '1h']),
    points: z.array(z.object({ ts: instant, avg: z.number(), min: z.number(), max: z.number(), count })),
  })
  .meta({ id: 'Series' }) satisfies z.ZodType<SeriesDto>;

export const fleetPowerSchema = z
  .object({
    resolution: z.enum(['1m', '1h']),
    points: z.array(
      z.object({
        ts: instant,
        gridW: z.number(),
        solarW: z.number(),
        heatPumpW: z.number(),
        evW: z.number(),
      }),
    ),
  })
  .meta({ id: 'FleetPower' }) satisfies z.ZodType<FleetPowerDto>;

export const pipelineStatusSchema = z
  .object({
    readingsStored: count,
    duplicatesSkipped: count,
    deadLetters: count,
    writerLag: count,
    ratePerSecond: z.number(),
    endToEndP95Ms: z.number().nullable(),
  })
  .meta({ id: 'PipelineStatus' }) satisfies z.ZodType<PipelineStatusDto>;

export const anomalySchema = anomalyEventSchema
  .extend({ metric, ts: instant, detectedAt: instant })
  .meta({ id: 'Anomaly' });

export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: count,
  detail: z.string(),
  instance: z.string(),
});

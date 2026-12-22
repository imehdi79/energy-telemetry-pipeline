import type { AnomalyEvent, ReadingEvent } from './messages.js';
import type { DeviceType, Metric } from './metrics.js';

const MINUTE_MS = 60_000;

const ONLINE_WITHIN_MS: Record<ReadingEvent['source'], number> = {
  json: 2 * MINUTE_MS,
  // Battery and solar powered radio sensors report every 10 to 30 minutes; one lost telegram is normal.
  enocean: 60 * MINUTE_MS,
};

/** A device counts as online for this long after its last reading. */
export function onlineWithinMs(source: ReadingEvent['source']): number {
  return ONLINE_WITHIN_MS[source];
}

/** Response shapes of the read API. The dashboard and the browser demo implement against these. */
export interface DeviceDto {
  deviceId: string;
  siteId: string;
  type: DeviceType;
  source: ReadingEvent['source'];
  firstSeen: string;
  lastSeen: string;
  /** Seen within `onlineWithinMs(source)`. */
  online: boolean;
  latest: Partial<Record<Metric, { value: number; ts: string }>>;
}

export type Resolution = 'raw' | '1m' | '1h';

export interface SeriesPoint {
  ts: string;
  avg: number;
  min: number;
  max: number;
  count: number;
}

export interface SeriesDto {
  deviceId: string;
  metric: Metric;
  unit: string;
  resolution: Resolution;
  points: SeriesPoint[];
}

/** Fleet power per minute (or hour), summed over the devices' averages in that bucket. */
export interface FleetPowerPoint {
  ts: string;
  gridW: number;
  solarW: number;
  heatPumpW: number;
  evW: number;
}

export interface FleetPowerDto {
  resolution: '1m' | '1h';
  points: FleetPowerPoint[];
}

export interface PipelineStatusDto {
  /** Metric values stored since the first start. */
  readingsStored: number;
  /** Values that arrived again and were skipped by the primary key. */
  duplicatesSkipped: number;
  deadLetters: number;
  /** Messages on the readings topic that the writer has not committed yet. */
  writerLag: number;
  /** Values stored per second, averaged over the last minute. */
  ratePerSecond: number;
  /** Device timestamp to database commit, 95th percentile over the last minute. Null when idle. */
  endToEndP95Ms: number | null;
}

/** `GET /api/stream` (server-sent events): event name to payload. */
export interface StreamEvents {
  readings: ReadingEvent[];
  anomaly: AnomalyEvent;
  pipeline: PipelineStatusDto;
}

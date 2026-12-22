import type { Metric, ReadingEvent } from '@etp/contracts';
import { percentile } from '../common/percentile.js';

/** A device that was offline sends old readings later. Their age says nothing about this pipeline. */
const LATE_AFTER_MS = 60_000;

export interface ReadingRow {
  deviceId: string;
  metric: Metric;
  time: string;
  value: number;
  receivedAt: string;
}

export interface DeviceRow {
  deviceId: string;
  siteId: string;
  type: ReadingEvent['type'];
  source: ReadingEvent['source'];
  firstSeen: string;
  lastSeen: string;
}

export interface ReadingsBatch {
  /** Metric values that came in, repeated ones included. */
  received: number;
  readings: ReadingRow[];
  devices: DeviceRow[];
  latest: ReadingRow[];
  /** Device timestamps that count for the end-to-end latency, in ms. */
  punctual: number[];
}

/**
 * Turns events into rows without duplicates. Every list is sorted by its key: two writers that touch the
 * same rows then lock them in the same order and cannot deadlock.
 *
 * Timestamps are normalised to UTC with milliseconds, so comparing them as text compares them in time.
 */
export function toReadingsBatch(events: readonly ReadingEvent[]): ReadingsBatch {
  const readings = new Map<string, ReadingRow>();
  const latest = new Map<string, ReadingRow>();
  const devices = new Map<string, DeviceRow>();
  const punctual: number[] = [];
  let received = 0;

  for (const event of events) {
    for (const [metric, value] of Object.entries(event.metrics) as [Metric, number][]) {
      received += 1;
      const row = { deviceId: event.deviceId, metric, time: event.ts, value, receivedAt: event.receivedAt };
      const series = `${event.deviceId} ${metric}`;
      const key = `${series} ${event.ts}`;
      if (!readings.has(key)) readings.set(key, row);
      const newest = latest.get(series);
      if (!newest || newest.time < row.time) latest.set(series, row);
    }
    devices.set(event.deviceId, mergeDevice(devices.get(event.deviceId), event));
    const sentAt = Date.parse(event.ts);
    if (Date.parse(event.receivedAt) - sentAt <= LATE_AFTER_MS) punctual.push(sentAt);
  }

  return {
    received,
    readings: sortedByKey(readings),
    devices: sortedByKey(devices),
    latest: sortedByKey(latest),
    punctual,
  };
}

function mergeDevice(known: DeviceRow | undefined, event: ReadingEvent): DeviceRow {
  const { deviceId, siteId, type, source, ts } = event;
  if (!known) return { deviceId, siteId, type, source, firstSeen: ts, lastSeen: ts };
  if (ts > known.lastSeen) return { ...known, siteId, type, source, lastSeen: ts };
  return ts < known.firstSeen ? { ...known, firstSeen: ts } : known;
}

function sortedByKey<T>(rows: ReadonlyMap<string, T>): T[] {
  return [...rows].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
}

/** Milliseconds from device to `committedAt`. A device clock that runs ahead counts as zero. */
export function latencies(punctual: readonly number[], committedAt: number): number[] {
  return punctual.map((sentAt) => Math.max(0, committedAt - sentAt));
}

export function p95(values: readonly number[]): number | null {
  return percentile(values, 0.95);
}

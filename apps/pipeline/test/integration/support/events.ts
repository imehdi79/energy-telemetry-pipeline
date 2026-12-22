import { readingId } from '@etp/contracts';
import type { AnomalyEvent, ReadingEvent } from '@etp/contracts';

export function meterReading(
  deviceId: string,
  time: Date,
  metrics: ReadingEvent['metrics'] = { voltage_v: 230, active_power_w: 500 },
): ReadingEvent {
  const ts = time.toISOString();
  return {
    v: 1,
    id: readingId(deviceId, ts),
    siteId: 'test-site',
    deviceId,
    type: 'smart_meter',
    source: 'json',
    seq: 1,
    ts,
    receivedAt: ts,
    metrics,
  };
}

export function spike(id: string, deviceId: string, time: Date): AnomalyEvent {
  return {
    v: 1,
    id,
    siteId: 'test-site',
    deviceId,
    metric: 'active_power_w',
    kind: 'spike',
    severity: 'warning',
    ts: time.toISOString(),
    value: 9_000,
    expected: 500,
    score: 12.5,
    message: 'much higher than usual',
    detectedAt: time.toISOString(),
  };
}

export const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1_000);

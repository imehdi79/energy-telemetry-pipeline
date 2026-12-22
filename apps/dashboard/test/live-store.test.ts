import type { AnomalyEvent, DeviceDto, PipelineStatusDto, ReadingEvent } from '@etp/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { connectionOf, initialLiveState, STALE_AFTER_MS, useLiveStore } from '../src/state/live-store';
import { mergeAnomalies, mergeDevice } from '../src/state/merge';

const at = (second: number) => new Date(Date.UTC(2026, 0, 5, 10, 0, second)).toISOString();

const reading = (second: number, metrics: ReadingEvent['metrics']): ReadingEvent => ({
  v: 1,
  id: `m@${at(second)}`,
  siteId: 'a',
  deviceId: 'm',
  type: 'smart_meter',
  source: 'json',
  seq: null,
  ts: at(second),
  receivedAt: at(second),
  metrics,
});

const anomaly = (id: string, second: number, changes: Partial<AnomalyEvent> = {}): AnomalyEvent => ({
  v: 1,
  id,
  siteId: 'a',
  deviceId: 'm',
  metric: 'voltage_v',
  kind: 'spike',
  severity: 'warning',
  ts: at(second),
  value: 300,
  expected: 230,
  score: 4,
  message: 'Voltage jumped',
  detectedAt: at(second),
  ...changes,
});

const status: PipelineStatusDto = {
  readingsStored: 1,
  duplicatesSkipped: 0,
  deadLetters: 0,
  writerLag: 0,
  ratePerSecond: 1,
  endToEndP95Ms: null,
};

const store = () => useLiveStore.getState();

beforeEach(() => useLiveStore.setState(initialLiveState));

describe('live store', () => {
  it('keeps the newest value per metric when a late reading arrives', () => {
    store().addReadings(
      [reading(10, { voltage_v: 231 }), reading(5, { voltage_v: 229, frequency_hz: 50 })],
      1,
    );
    expect(store().devices.m).toEqual({
      lastSeen: at(10),
      latest: { voltage_v: { value: 231, ts: at(10) }, frequency_hz: { value: 50, ts: at(5) } },
    });
  });

  it('ignores an anomaly it already has and sorts by time', () => {
    store().addAnomaly(anomaly('new', 9), 1);
    store().addAnomaly(anomaly('old', 3), 2);
    store().addAnomaly(anomaly('new', 9), 3);
    expect(store().anomalies.map(({ id }) => id)).toEqual(['new', 'old']);
  });

  it('forgets pipeline samples after fifteen minutes', () => {
    store().addPipeline(status, 0);
    store().addPipeline(status, 14 * 60_000);
    store().addPipeline(status, 16 * 60_000);
    expect(store().pipelineHistory.map((sample) => sample.at)).toEqual([14 * 60_000, 16 * 60_000]);
  });
});

it('derives the connection from the stream and the age of the last event', () => {
  const open = { stream: { state: 'open' } as const, lastEventAt: 1000 };
  expect(connectionOf(initialLiveState, 0)).toBe('connecting');
  expect(connectionOf(open, 2000)).toBe('live');
  expect(connectionOf(open, 1001 + STALE_AFTER_MS)).toBe('stale');
  expect(connectionOf({ ...open, stream: { state: 'retrying', attempt: 1, retryAt: 0 } }, 2000)).toBe(
    'retrying',
  );
});

describe('merging REST and stream', () => {
  const listed: DeviceDto = {
    deviceId: 'm',
    siteId: 'a',
    type: 'smart_meter',
    source: 'json',
    firstSeen: at(0),
    lastSeen: at(5),
    online: true,
    latest: { voltage_v: { value: 230, ts: at(5) } },
  };

  it('takes the newer value from either side and updates "online"', () => {
    const live = { lastSeen: at(8), latest: { voltage_v: { value: 233, ts: at(8) } } };
    const merged = mergeDevice(listed, live, Date.parse(at(8)));
    expect(merged).toMatchObject({ lastSeen: at(8), online: true, latest: live.latest });
    expect(mergeDevice(listed, undefined, Date.parse(at(5)) + 121_000).online).toBe(false);
  });

  it('gives a radio sensor an hour before it counts as offline', () => {
    const sensor: DeviceDto = { ...listed, source: 'enocean' };
    expect(mergeDevice(sensor, undefined, Date.parse(at(5)) + 30 * 60_000).online).toBe(true);
    expect(mergeDevice(sensor, undefined, Date.parse(at(5)) + 61 * 60_000).online).toBe(false);
  });

  it('adds live anomalies that pass the filter, once', () => {
    const live = [anomaly('b', 9), anomaly('c', 8, { kind: 'flatline' }), anomaly('a', 1)];
    const merged = mergeAnomalies([anomaly('a', 1)], live, { kind: 'spike' });
    expect(merged.map(({ id }) => id)).toEqual(['b', 'a']);
  });
});

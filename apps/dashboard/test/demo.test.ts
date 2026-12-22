import type { AnomalyEvent, PipelineStatusDto, ReadingEvent } from '@etp/contracts';
import { createFleet } from '@etp/devices';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DemoDataSource } from '../src/data/demo/demo-source';
import { Rollup } from '../src/data/demo/history';
import { corrupt, parseMessage } from '../src/data/demo/intake';

const NOW = Date.UTC(2026, 5, 10, 12, 0, 0);
const HOUR = 3_600_000;

describe('intake', () => {
  const messages = createFleet({ seed: 3 }).tick(new Date(NOW));
  const wires = messages.map(({ topic, message }) => ({ topic, payload: JSON.stringify(message) }));
  const receivedAt = new Date(NOW).toISOString();

  it('decodes every message to the reading the device meant', () => {
    expect(messages.some(({ kind }) => kind === 'enocean')).toBe(true);
    wires.forEach((wire, index) => {
      expect(parseMessage(wire, receivedAt)).toEqual({ ok: true, event: messages[index]!.reading });
    });
  });

  it('refuses every damaged message', () => {
    const reasons = wires.map((wire) => {
      const verdict = parseMessage(corrupt(wire), receivedAt);
      return verdict.ok ? 'accepted' : verdict.reason;
    });
    expect(new Set(reasons)).toEqual(new Set(['invalid_json', 'invalid_telegram']));
  });

  it('refuses a device that writes to the topic of another one', () => {
    const wire = { ...wires[0]!, topic: 'telemetry/v1/ulm/someone-else/readings' };
    expect(parseMessage(wire, receivedAt)).toEqual({ ok: false, reason: 'device_mismatch' });
  });
});

it('rolls values up into buckets and forgets the oldest', () => {
  const rollup = new Rollup(60_000, 10);
  rollup.add(0, 1);
  rollup.add(30_000, 3);
  expect(rollup.points(0, 1)).toEqual([{ ts: new Date(0).toISOString(), avg: 2, min: 1, max: 3, count: 2 }]);
  for (let minute = 1; minute < 40; minute += 1) rollup.add(minute * 60_000, minute);
  expect(rollup.points(0, 40 * 60_000).length).toBeLessThanOrEqual(11);
});

describe('DemoDataSource', () => {
  const readings: ReadingEvent[] = [];
  const anomalies: AnomalyEvent[] = [];
  const statuses: PipelineStatusDto[] = [];
  let source: DemoDataSource;
  let stop: () => void;

  beforeAll(async () => {
    vi.useFakeTimers({ now: NOW });
    source = new DemoDataSource();
    await vi.runAllTimersAsync();
    stop = source.subscribe({
      onReadings: (events) => readings.push(...events),
      onAnomaly: (event) => anomalies.push(event),
      onPipeline: (status) => statuses.push(status),
      onStatus: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
  });
  afterAll(() => {
    stop();
    vi.useRealTimers();
  });

  it('has a full day of minutes and a week of hours', async () => {
    const now = Date.now();
    const day = await source.fleetPower({ from: now - 24 * HOUR, to: now });
    expect(day.resolution).toBe('1m');
    expect(day.points.length).toBeGreaterThanOrEqual(1440);
    const week = await source.readings('ulm-meter-1', 'voltage_v', { from: now - 7 * 24 * HOUR, to: now });
    expect(week.resolution).toBe('1h');
    expect(week.points.length).toBeGreaterThanOrEqual(168);
  });

  it('delivers each reading once although some are sent twice', () => {
    const ids = readings.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(readings.map(({ source: origin }) => origin))).toEqual(new Set(['json', 'enocean']));
    expect(statuses.at(-1)!.duplicatesSkipped).toBeGreaterThan(0);
    expect(statuses.at(-1)!.deadLetters).toBeGreaterThan(0);
  });

  it('reports a steady rate from the first moment', () => {
    for (const { ratePerSecond } of statuses) {
      expect(ratePerSecond).toBeGreaterThan(15);
      expect(ratePerSecond).toBeLessThan(35);
    }
  });

  it('finds faults in the history and in the live data', async () => {
    const kinds = new Set((await source.anomalies({ limit: 100 })).map(({ kind }) => kind));
    expect(kinds).toEqual(new Set(['spike', 'flatline', 'low_cop', 'grid_frequency']));
    expect(anomalies.length).toBeGreaterThan(0);
  });

  it('has one device that went silent', async () => {
    const offline = (await source.devices()).filter((device) => !device.online);
    expect(offline).toHaveLength(1);
  });

  it('refuses unknown devices and metrics like the API', async () => {
    await expect(source.device('nobody')).rejects.toMatchObject({ status: 404 });
    const range = { from: 0, to: NOW };
    await expect(source.readings('ulm-meter-1', 'pv_power_w', range)).rejects.toMatchObject({ status: 404 });
  });

  it('fills the pause of a tab that slept in the background', async () => {
    stop();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    stop = source.subscribe({
      onReadings: () => undefined,
      onAnomaly: () => undefined,
      onPipeline: () => undefined,
      onStatus: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const now = Date.now();
    const { points } = await source.fleetPower({ from: now - 30 * 60_000, to: now });
    expect(points.length).toBeGreaterThanOrEqual(30);
  });
});

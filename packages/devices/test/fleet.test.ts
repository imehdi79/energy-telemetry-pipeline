import { deviceMessageSchema, enoceanMessageSchema, METRICS, readingEventSchema } from '@etp/contracts';
import type { Metric } from '@etp/contracts';
import { describe, expect, it } from 'vitest';
import { createFleet, sitesNamed } from '../src/index.js';
import type { FleetMessage, FleetOptions } from '../src/index.js';

const MINUTE = 60_000;
const START = Date.parse('2026-04-14T00:00:00Z');

function run(options: FleetOptions, ticks: number, stepMs: number, startMs = START): FleetMessage[][] {
  const fleet = createFleet(options);
  return Array.from({ length: ticks }, (_, i) => fleet.tick(new Date(startMs + i * stepMs)));
}

describe('fleet', () => {
  it('has five sites and 55 devices with unique ids by default', () => {
    const { devices } = createFleet();
    expect(devices).toHaveLength(55);
    expect(new Set(devices.map((d) => d.deviceId)).size).toBe(55);
    expect([...new Set(devices.map((d) => d.siteId))]).toEqual([
      'ulm',
      'aachen',
      'kiel',
      'leipzig',
      'freiburg',
    ]);
  });

  it('keeps ids unique in a large fleet', () => {
    const { devices } = createFleet({ sites: sitesNamed(200), devicesPerSite: 30 });
    expect(new Set(devices.map((d) => d.deviceId)).size).toBe(6_000);
  });

  it('repeats itself exactly for the same seed, and differs for another', () => {
    const options = { seed: 9, anomalies: { perHour: 30 } };
    const first = JSON.stringify(run(options, 200, MINUTE));
    expect(JSON.stringify(run(options, 200, MINUTE))).toBe(first);
    expect(JSON.stringify(run({ ...options, seed: 10 }, 200, MINUTE))).not.toBe(first);
  });

  it('sends only valid messages through the whole year, with faults', () => {
    for (let month = 0; month < 12; month++) {
      const ticks = run(
        { seed: month, anomalies: { perHour: 20 } },
        96,
        15 * MINUTE,
        Date.UTC(2026, month, 8),
      );
      for (const item of ticks.flat()) {
        if (item.kind === 'json') deviceMessageSchema.parse(item.message);
        else enoceanMessageSchema.parse(item.message);
        readingEventSchema.parse(item.reading);
      }
    }
  });

  it('balances: the meter shows household + heat pump + charger - solar', () => {
    const fleet = createFleet({ seed: 3 });
    for (let i = 0; i < 288; i++) {
      const messages = fleet.tick(new Date(START + i * 5 * MINUTE));
      const value = (device: string, metric: Metric) =>
        messages.find((m) => m.deviceId === device)!.reading.metrics[metric]!;
      const expected =
        fleet.snapshot('kiel')!.householdW +
        value('kiel-hp-1', 'electrical_power_w') +
        value('kiel-ev-1', 'charging_power_w') -
        value('kiel-pv-1', 'pv_power_w');
      // Four values, each rounded to a watt.
      expect(Math.abs(value('kiel-meter-1', 'active_power_w') - expected)).toBeLessThanOrEqual(2);
    }
  });

  it('counts the tenant once: the sub-meter is part of what the smart meter shows', () => {
    const fleet = createFleet({ seed: 3 });
    const tenant = fleet.devices.find((d) => d.siteId === 'kiel' && d.type === 'sub_meter')!;
    const seen = new Set<string>();
    for (let i = 0; i < 288; i++) {
      const messages = fleet.tick(new Date(START + i * 5 * MINUTE));
      const { metrics } = messages.find((m) => m.deviceId === tenant.deviceId)!.reading;
      Object.keys(metrics).forEach((metric) => seen.add(metric));
      const household = fleet.snapshot('kiel')!.householdW;
      if (metrics.sub_meter_power_w !== undefined) expect(metrics.sub_meter_power_w).toBeLessThan(household);
      const gridMeters = messages.filter((m) => m.siteId === 'kiel' && 'active_power_w' in m.reading.metrics);
      expect(gridMeters.map((m) => m.deviceId)).toEqual(['kiel-meter-1']);
    }
    expect(seen).toEqual(new Set(['sub_meter_power_w', 'sub_meter_energy_kwh']));
  });

  it('counts energy that matches the power, and never backwards', () => {
    const ticks = run({ seed: 4 }, 2 * 1440, MINUTE);
    const series = (device: string, metric: Metric) =>
      ticks.map((messages) => messages.find((m) => m.deviceId === device)!.reading.metrics[metric]!);
    const yielded = series('ulm-pv-1', 'energy_yield_kwh');
    const integrated = series('ulm-pv-1', 'pv_power_w').reduce((sum, watts) => sum + watts / 60_000, 0);
    expect(yielded.at(-1)! - yielded[0]!).toBeCloseTo(integrated, 0);

    const previous = new Map<string, number>();
    for (const { deviceId, reading } of ticks.flat()) {
      for (const [metric, value] of Object.entries(reading.metrics) as Array<[Metric, number]>) {
        if (METRICS[metric].kind !== 'counter') continue;
        const key = `${deviceId}/${metric}`;
        expect(value, key).toBeGreaterThanOrEqual(previous.get(key) ?? 0);
        previous.set(key, value);
      }
    }
  });

  it('reports nothing when the clock stands still or goes back', () => {
    const fleet = createFleet();
    expect(fleet.tick(new Date(START))).toHaveLength(55);
    expect(fleet.tick(new Date(START))).toEqual([]);
    expect(fleet.tick(new Date(START - 1))).toEqual([]);
    expect(fleet.tick(new Date(START + 1))).toHaveLength(55);
  });

  it('leaves out equipment on small sites', () => {
    const [messages] = run({ devicesPerSite: 2, sites: sitesNamed(1) }, 1, MINUTE);
    expect(messages!.map((m) => m.deviceId)).toEqual(['ulm-meter-1', 'ulm-pv-1']);
  });
});

describe('faults', () => {
  const faulty = (kind: 'spike' | 'flatline' | 'low_cop' | 'grid_frequency') => {
    const fleet = createFleet({ seed: 2 });
    for (let i = 0; i < 60; i++) fleet.tick(new Date(START + i * 10_000));
    fleet.inject(kind);
    const later = Array.from({ length: 1200 }, (_, i) => fleet.tick(new Date(START + (60 + i) * 10_000)));
    return later.flat().filter((m) => m.anomaly !== undefined);
  };

  it('are absent unless asked for', () => {
    expect(
      run({}, 500, MINUTE)
        .flat()
        .some((m) => m.anomaly),
    ).toBe(false);
  });

  it('spike: one reading', () => {
    expect(faulty('spike')).toHaveLength(1);
  });

  it('flatline: one voltage for at least eight minutes', () => {
    const readings = faulty('flatline');
    expect(readings.length).toBeGreaterThanOrEqual(48);
    expect(new Set(readings.map((m) => m.reading.metrics.voltage_v)).size).toBe(1);
  });

  it('low_cop: less heat than electricity', () => {
    const readings = faulty('low_cop');
    expect(readings.length).toBeGreaterThan(30);
    for (const { reading } of readings) {
      expect(reading.metrics.thermal_power_w! / reading.metrics.electrical_power_w!).toBeCloseTo(0.9, 2);
    }
  });

  it('grid_frequency: outside the normal band', () => {
    const readings = faulty('grid_frequency');
    expect(readings.length).toBeGreaterThan(5);
    for (const { reading } of readings) {
      expect(Math.abs(reading.metrics.frequency_hz! - 50)).toBeGreaterThan(0.3);
    }
  });
});

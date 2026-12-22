import { describe, expect, it } from 'vitest';
import { charge, chargerAt } from '../src/models/ev-charger.js';
import { coefficientOfPerformance, initialHeatPump, stepHeatPump } from '../src/models/heat-pump.js';
import { inverterPower } from '../src/models/solar-inverter.js';
import { clearSkyIrradiance, sinElevation } from '../src/models/sun.js';
import { HOUR_MS, MINUTE_MS } from '../src/models/time.js';
import { hash01, seedFrom, smoothNoise } from '../src/prng.js';

const ULM = { latitude: 48.4, longitude: 9.99 };
const degrees = (sine: number) => (Math.asin(sine) * 180) / Math.PI;

function highestSun(day: string): { elevation: number; hour: number } {
  const start = Date.parse(day);
  let best = { elevation: -90, hour: 0 };
  for (let minute = 0; minute < 1440; minute++) {
    const elevation = degrees(sinElevation(start + minute * MINUTE_MS, ULM));
    if (elevation > best.elevation) best = { elevation, hour: minute / 60 };
  }
  return best;
}

describe('sun', () => {
  // At solar noon the height is 90° - latitude + declination.
  it.each([
    ['2026-06-21T00:00:00Z', 65.0],
    ['2026-12-21T00:00:00Z', 18.2],
    ['2026-03-20T00:00:00Z', 41.6],
  ])('stands at the right height at noon on %s', (day, expected) => {
    const { elevation, hour } = highestSun(day);
    expect(Math.abs(elevation - expected)).toBeLessThan(1);
    // 9.99° east of Greenwich: noon comes 40 minutes before 12:00 UTC, give or take the equation of time.
    expect(Math.abs(hour - 11.33)).toBeLessThan(0.3);
  });

  it('gives no light at night and at most about 1100 W/m²', () => {
    expect(clearSkyIrradiance(Date.parse('2026-06-21T00:00:00Z'), ULM)).toBe(0);
    for (let hour = 0; hour < 365 * 24; hour++) {
      const value = clearSkyIrradiance(Date.UTC(2026, 0, 1) + hour * HOUR_MS, ULM);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1150);
    }
  });

  it('is what the inverter follows', () => {
    const power = (irradianceWm2: number) =>
      inverterPower({ peakW: 10_000 }, { outdoorC: 15, cloudCover: 0, irradianceWm2 });
    expect(power(0)).toBe(0);
    expect(power(500)).toBeGreaterThan(4_000);
    expect(power(1000)).toBeGreaterThan(power(500));
    expect(power(1400)).toBeLessThanOrEqual(9_000);
  });
});

describe('heat pump', () => {
  it('needs more electricity for the same heat when it is cold', () => {
    expect(coefficientOfPerformance(10, 35)).toBeGreaterThan(coefficientOfPerformance(-10, 45));
    expect(coefficientOfPerformance(-10, 45)).toBeGreaterThan(2);
    expect(coefficientOfPerformance(7, 35)).toBeLessThan(5.5);
  });

  it('cycles instead of running through', () => {
    const spec = { thermalW: 8_000, lossWPerK: 170 };
    let state = initialHeatPump(2, 0.2);
    let starts = 0;
    for (let minute = 0; minute < 1440; minute++) {
      const next = stepHeatPump(spec, state, 2, 1 / 60);
      if (next.state.running && !state.running) starts++;
      state = next.state;
    }
    expect(starts).toBeGreaterThan(10);
    expect(starts).toBeLessThan(48);
  });
});

describe('charger', () => {
  it('delivers what its power adds up to', () => {
    const step = 1 / 3600;
    let energy = 0;
    for (let i = 0; i < 6 * 3600; i++) energy += charge(11_000, 20_000, (i + 0.5) * step).powerW * step;
    const { energyWh, powerW } = charge(11_000, 20_000, 6);
    expect(energyWh).toBeCloseTo(energy, -1);
    expect(energyWh).toBeLessThan(20_000);
    expect(powerW).toBe(0);
  });

  it.each(['home', 'work'] as const)('has sessions that start at zero and only grow (%s)', (use) => {
    const spec = { seed: 7, maxW: 11_000, use };
    let previous = chargerAt(spec, 0);
    let sessions = 0;
    for (let minute = 1; minute < 20 * 1440; minute++) {
      const now = chargerAt(spec, minute * MINUTE_MS);
      if (now.connected && !previous.connected) sessions++;
      if (now.connected && previous.connected) {
        expect(now.sessionKwh).toBeGreaterThanOrEqual(previous.sessionKwh);
      }
      if (!now.connected) expect(now.powerW).toBe(0);
      previous = now;
    }
    expect(sessions).toBeGreaterThan(10);
    expect(sessions).toBeLessThanOrEqual(20);
  });
});

describe('noise', () => {
  it('is uniform enough and stays the same', () => {
    const seed = seedFrom('test');
    const values = Array.from({ length: 10_000 }, (_, i) => hash01(seed, 1_780_000_000_000 + i * 1000));
    const mean = values.reduce((a, b) => a + b) / values.length;
    expect(mean).toBeGreaterThan(0.48);
    expect(mean).toBeLessThan(0.52);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
    expect(hash01(seed, 5)).toBe(hash01(seed, 5));
  });

  it('has no steps', () => {
    for (let x = -3; x < 3; x += 0.001) {
      expect(Math.abs(smoothNoise(1, x + 0.001) - smoothNoise(1, x))).toBeLessThan(0.004);
    }
  });
});

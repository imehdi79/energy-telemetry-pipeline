import { clamp } from '../math.js';
import { hash01, seedFrom, smoothNoise } from '../prng.js';
import { HOUR_MS, MINUTE_MS } from './time.js';

export function roomClimate(seed: number, timeMs: number): { temperatureC: number; humidityPct: number } {
  return {
    temperatureC: clamp(21 + 1.8 * smoothNoise(seedFrom(seed, 'room'), timeMs / (3 * HOUR_MS)), 0, 40),
    humidityPct: clamp(46 + 11 * smoothNoise(seedFrom(seed, 'air'), timeMs / (2 * HOUR_MS)), 0, 100),
  };
}

export function cellarTemperature(seed: number, timeMs: number): number {
  return 13 + 2.5 * smoothNoise(seedFrom(seed, 'cellar'), timeMs / (12 * HOUR_MS));
}

/** Windows are opened for a few minutes at a time. */
export function windowOpen(seed: number, timeMs: number): boolean {
  const slot = Math.floor(timeMs / (30 * MINUTE_MS));
  const openMinutes = hash01(seedFrom(seed, 'window'), slot) > 0.8 ? 8 : 0;
  return timeMs % (30 * MINUTE_MS) < openMinutes * MINUTE_MS;
}

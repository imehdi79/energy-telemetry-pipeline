import { hash01, seedFrom, smoothNoise } from '../prng.js';
import { MINUTE_MS, SECOND_MS } from './time.js';

const jitter = (seed: number, timeMs: number) => 2 * hash01(seed, timeMs) - 1;

/** One value for all sites: they hang on the same European grid. */
export function gridFrequency(seed: number, timeMs: number): number {
  return (
    50 +
    0.02 * smoothNoise(seedFrom(seed, 'balance'), timeMs / (4 * MINUTE_MS)) +
    0.004 * smoothNoise(seedFrom(seed, 'ripple'), timeMs / (20 * SECOND_MS))
  );
}

/** Local voltage: it sags under load and rises when the site feeds in. */
export function siteVoltage(seed: number, timeMs: number, gridW: number): number {
  return (
    231 +
    2 * smoothNoise(seedFrom(seed, 'voltage'), timeMs / (15 * MINUTE_MS)) +
    0.4 * jitter(seedFrom(seed, 'sensor'), timeMs) -
    gridW / 5_000
  );
}

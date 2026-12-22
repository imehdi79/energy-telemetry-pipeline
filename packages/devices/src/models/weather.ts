import { bump, clamp } from '../math.js';
import { seedFrom, smoothNoise } from '../prng.js';
import { clearSkyIrradiance } from './sun.js';
import type { Location } from './sun.js';
import { DAY_MS, dayOfYear, HOUR_MS, localHour, MINUTE_MS } from './time.js';

export interface Weather {
  outdoorC: number;
  /** 0 is a clear sky, 1 fully overcast. */
  cloudCover: number;
  /** On the roof, after clouds. */
  irradianceWm2: number;
}

function outdoorTemperature(seed: number, timeMs: number): number {
  const seasonal = 10 - 9.5 * Math.cos((2 * Math.PI * (dayOfYear(timeMs) - 20)) / 365);
  const hour = localHour(timeMs);
  const daily = 6 * bump(hour, 15, 4) - 2;
  return seasonal + daily + 4 * smoothNoise(seedFrom(seed, 'front'), timeMs / (2 * DAY_MS));
}

function cloudCover(seed: number, timeMs: number): number {
  const fronts = smoothNoise(seedFrom(seed, 'fronts'), timeMs / (5 * HOUR_MS));
  const patches = smoothNoise(seedFrom(seed, 'patches'), timeMs / (9 * MINUTE_MS));
  return clamp(0.5 + 0.5 * fronts + 0.25 * patches, 0, 1);
}

export function weatherAt(seed: number, location: Location, timeMs: number): Weather {
  const clouds = cloudCover(seed, timeMs);
  // Kasten and Czeplak: thin cloud costs little, a closed cover about three quarters.
  const transmission = 1 - 0.75 * clouds ** 3.4;
  return {
    outdoorC: outdoorTemperature(seed, timeMs),
    cloudCover: clouds,
    irradianceWm2: clearSkyIrradiance(timeMs, location) * transmission,
  };
}

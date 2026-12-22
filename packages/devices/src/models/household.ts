import { bump } from '../math.js';
import { hash01, seedFrom, smoothNoise } from '../prng.js';
import { localHour, MINUTE_MS } from './time.js';

/** Lights, cooking, fridges: everything behind the meter that has no device of its own. */
export function householdLoad(seed: number, scale: number, timeMs: number): number {
  const hour = localHour(timeMs);
  const habits = 280 + 500 * bump(hour, 7.5, 1.2) + 350 * bump(hour, 12.5, 1.5) + 900 * bump(hour, 19.5, 2);
  const drift = 1 + 0.15 * smoothNoise(seedFrom(seed, 'drift'), timeMs / (4 * MINUTE_MS));
  // An oven or a kettle now and then, for one five-minute slot.
  const slot = Math.floor(timeMs / (5 * MINUTE_MS));
  const appliance = hash01(seedFrom(seed, 'appliance'), slot) > 0.93 ? 1_800 : 0;
  return scale * (habits * drift + appliance);
}

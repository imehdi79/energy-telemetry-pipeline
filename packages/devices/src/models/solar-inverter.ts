import { clamp } from '../math.js';
import type { Weather } from './weather.js';

export interface InverterSpec {
  peakW: number;
}

/** Below this the inverter sleeps. */
const START_UP_W = 15;
const SYSTEM_EFFICIENCY = 0.93;
const LOSS_PER_KELVIN = 0.004;

export function moduleTemperature({ outdoorC, irradianceWm2 }: Weather): number {
  return outdoorC + 0.03 * irradianceWm2;
}

export function inverterPower({ peakW }: InverterSpec, weather: Weather): number {
  const temperatureFactor = 1 - LOSS_PER_KELVIN * (moduleTemperature(weather) - 25);
  const watts = peakW * (weather.irradianceWm2 / 1000) * temperatureFactor * SYSTEM_EFFICIENCY;
  return watts < START_UP_W ? 0 : clamp(watts, 0, peakW * 0.9);
}

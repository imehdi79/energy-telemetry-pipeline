import { between, hash01, seedFrom } from '../prng.js';
import { HOUR_MS, localDay, DAY_MS } from './time.js';

export interface ChargerSpec {
  seed: number;
  maxW: number;
  /** Cars at home arrive in the evening, cars at work in the morning. */
  use: 'home' | 'work';
}

export interface ChargerOutput {
  powerW: number;
  sessionKwh: number;
  connected: boolean;
}

/** Local clock hours, `[earliest, latest]`; a departure above 24 is on the next day. */
const HABITS = {
  home: { arrival: [16.5, 20], departure: [30, 32.5] },
  work: { arrival: [7, 9.5], departure: [15.5, 18] },
} as const;

const DAILY_USE = 0.8;
/** The last part of the battery charges slower and slower. */
const TAPER_SHARE = 0.12;
const CUT_OFF_W = 150;

const IDLE: ChargerOutput = { powerW: 0, sessionKwh: 0, connected: false };

function sessionOn({ seed, use }: ChargerSpec, day: number) {
  if (hash01(seedFrom(seed, 'used'), day) > DAILY_USE) return undefined;
  const { arrival, departure } = HABITS[use];
  // `day` counts local days, so midnight is an hour before midnight UTC.
  const midnight = day * DAY_MS - HOUR_MS;
  return {
    start: midnight + between(seedFrom(seed, 'arrival'), day, arrival[0], arrival[1]) * HOUR_MS,
    end: midnight + between(seedFrom(seed, 'departure'), day, departure[0], departure[1]) * HOUR_MS,
    needWh: between(seedFrom(seed, 'need'), day, 7_000, 38_000),
  };
}

/** Constant power, then an exponential taper. Solved in closed form, so it needs no state. */
export function charge(maxW: number, needWh: number, hours: number): { powerW: number; energyWh: number } {
  const taperWh = needWh * TAPER_SHARE;
  const constantHours = (needWh - taperWh) / maxW;
  if (hours <= constantHours) return { powerW: maxW, energyWh: maxW * hours };
  const lastHours = (taperWh / maxW) * Math.log(maxW / CUT_OFF_W);
  const taperHours = Math.min(hours - constantHours, lastHours);
  const rest = Math.exp((-maxW * taperHours) / taperWh);
  return { powerW: taperHours < lastHours ? maxW * rest : 0, energyWh: needWh - taperWh * rest };
}

export function chargerAt(spec: ChargerSpec, timeMs: number): ChargerOutput {
  const today = localDay(timeMs);
  for (const day of [today, today - 1]) {
    const session = sessionOn(spec, day);
    if (!session || timeMs < session.start || timeMs >= session.end) continue;
    const { powerW, energyWh } = charge(spec.maxW, session.needWh, (timeMs - session.start) / HOUR_MS);
    return { powerW, sessionKwh: energyWh / 1000, connected: true };
  }
  return IDLE;
}

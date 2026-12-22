export const SECOND_MS = 1_000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** 1 on 1 January. */
export function dayOfYear(timeMs: number): number {
  const year = new Date(timeMs).getUTCFullYear();
  return Math.floor((timeMs - Date.UTC(year, 0, 1)) / DAY_MS) + 1;
}

/** Hours since midnight in Central European standard time; habits follow the clock, not the sun. */
export function localHour(timeMs: number): number {
  return ((timeMs + HOUR_MS) % DAY_MS) / HOUR_MS;
}

/** Counts days in the same time zone as `localHour`. */
export function localDay(timeMs: number): number {
  return Math.floor((timeMs + HOUR_MS) / DAY_MS);
}

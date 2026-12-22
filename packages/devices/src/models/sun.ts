import { dayOfYear, DAY_MS, HOUR_MS } from './time.js';

export interface Location {
  latitude: number;
  longitude: number;
}

const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Roof pitch of the arrays; they all face south. */
const TILT = rad(35);
const DIFFUSE_SHARE = 0.15;

function sunAngles(timeMs: number, longitude: number) {
  const day = dayOfYear(timeMs);
  const declination = rad(23.44) * Math.sin((2 * Math.PI * (284 + day)) / 365);
  const b = (2 * Math.PI * (day - 81)) / 364;
  const equationOfTimeMinutes = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const solarHour = (timeMs % DAY_MS) / HOUR_MS + longitude / 15 + equationOfTimeMinutes / 60;
  return { declination, hourAngle: rad(15 * (solarHour - 12)) };
}

/** Sine of the sun's height above the horizon; negative at night. */
export function sinElevation(timeMs: number, { latitude, longitude }: Location): number {
  const { declination, hourAngle } = sunAngles(timeMs, longitude);
  const phi = rad(latitude);
  return Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hourAngle);
}

/** Irradiance in W/m² on a south-facing roof under a clear sky. */
export function clearSkyIrradiance(timeMs: number, location: Location): number {
  const height = sinElevation(timeMs, location);
  if (height <= 0) return 0;
  // Haurwitz: clear-sky irradiance on level ground from the height of the sun alone.
  const horizontal = 1098 * height * Math.exp(-0.057 / height);
  const { declination, hourAngle } = sunAngles(timeMs, location.longitude);
  const tilted = rad(location.latitude) - TILT;
  const incidence =
    Math.sin(tilted) * Math.sin(declination) + Math.cos(tilted) * Math.cos(declination) * Math.cos(hourAngle);
  // Near the horizon the division would blow up a beam that is in reality almost gone.
  const beam = (horizontal * (1 - DIFFUSE_SHARE)) / Math.max(height, 0.08);
  return horizontal * DIFFUSE_SHARE + beam * Math.max(0, incidence);
}

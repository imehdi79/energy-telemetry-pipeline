import type { DeviceType, Eep } from '@etp/contracts';
import { round } from '../math.js';
import type { Metrics } from '../types.js';
import type { Parsed } from './esp3.js';

const RORG_1BS = 0xd5;
const RORG_4BS = 0xa5;
/** DB0.3. Zero marks a teach-in telegram, which introduces a sensor and carries no reading. */
const LRN_BIT = 0x08;

export interface Profile {
  rorg: number;
  payloadLength: number;
  type: DeviceType;
  decode(payload: readonly number[]): Parsed<Metrics>;
  encode(metrics: Metrics): number[];
}

function required(metrics: Metrics, name: keyof Metrics, min: number, max: number): number {
  const value = metrics[name];
  if (value === undefined) throw new RangeError(`${name} is required by this profile`);
  if (!(value >= min && value <= max)) throw new RangeError(`${name} ${value} is outside ${min}..${max}`);
  return value;
}

/** A5-02-05: DB1 falls from 255 to 0 while the temperature rises from 0 to 40 °C. */
const temperature: Profile = {
  rorg: RORG_4BS,
  payloadLength: 4,
  type: 'environment_sensor',
  decode: (payload) => ({
    ok: true,
    value: { temperature_c: round(((255 - payload[2]!) / 255) * 40, 2) },
  }),
  encode: (metrics) => {
    const celsius = required(metrics, 'temperature_c', 0, 40);
    return [0, 0, 255 - Math.round((celsius / 40) * 255), LRN_BIT];
  },
};

const T_SENSOR_AVAILABLE = 0x02;

/** A5-04-01: DB2 is humidity, DB1 temperature, both 0..250. DB0.1 says whether there is a T-sensor. */
const temperatureHumidity: Profile = {
  rorg: RORG_4BS,
  payloadLength: 4,
  type: 'environment_sensor',
  decode: (payload) => {
    const [, humidity, celsius, flags] = payload as [number, number, number, number];
    if (humidity > 250) return { ok: false, error: `humidity byte ${humidity} is above 250` };
    const metrics: Metrics = { humidity_pct: round((humidity / 250) * 100, 1) };
    if (flags & T_SENSOR_AVAILABLE) {
      if (celsius > 250) return { ok: false, error: `temperature byte ${celsius} is above 250` };
      metrics.temperature_c = round((celsius / 250) * 40, 2);
    }
    return { ok: true, value: metrics };
  },
  encode: (metrics) => {
    const humidity = Math.round((required(metrics, 'humidity_pct', 0, 100) / 100) * 250);
    if (metrics.temperature_c === undefined) return [0, humidity, 0, LRN_BIT];
    const celsius = Math.round((required(metrics, 'temperature_c', 0, 40) / 40) * 250);
    return [0, humidity, celsius, LRN_BIT | T_SENSOR_AVAILABLE];
  },
};

const CURRENT_VALUE = 0x04;
const MAX_24_BIT = 0xff_ffff;

/**
 * A5-12-01: a 24-bit reading, divided by 10^DB0[1..0]. DB0.2 selects cumulative kWh or current W, and
 * DB0[7..4] is the tariff. Only tariff 0 is read: each tariff has its own counter, and mixed into one series
 * they would jump back and forth.
 */
const electricityMeter: Profile = {
  rorg: RORG_4BS,
  payloadLength: 4,
  type: 'sub_meter',
  decode: (payload) => {
    const [high, middle, low, flags] = payload as [number, number, number, number];
    const tariff = flags >> 4;
    if (tariff !== 0) return { ok: false, error: `tariff ${tariff} is not supported, only tariff 0` };
    const digits = flags & 0x03;
    const value = round((high * 0x1_0000 + middle * 0x100 + low) / 10 ** digits, digits);
    return {
      ok: true,
      value: flags & CURRENT_VALUE ? { sub_meter_power_w: value } : { sub_meter_energy_kwh: value },
    };
  },
  encode: (metrics) => {
    const isPower = metrics.sub_meter_power_w !== undefined;
    if (isPower && metrics.sub_meter_energy_kwh !== undefined) {
      throw new RangeError('one telegram carries either power or energy, not both');
    }
    const value = required(metrics, isPower ? 'sub_meter_power_w' : 'sub_meter_energy_kwh', 0, MAX_24_BIT);
    // The finest divisor that still fits into 24 bits keeps the most precision.
    const digits = [3, 2, 1].find((d) => Math.round(value * 10 ** d) <= MAX_24_BIT) ?? 0;
    const raw = Math.round(value * 10 ** digits);
    const flags = LRN_BIT | (isPower ? CURRENT_VALUE : 0) | digits;
    return [raw >> 16, (raw >> 8) & 0xff, raw & 0xff, flags];
  },
};

/** D5-00-01: DB0.0 is 1 while the contact is closed. */
const contact: Profile = {
  rorg: RORG_1BS,
  payloadLength: 1,
  type: 'environment_sensor',
  decode: (payload) => ({ ok: true, value: { contact_open: payload[0]! & 0x01 ? 0 : 1 } }),
  encode: (metrics) => [LRN_BIT | (required(metrics, 'contact_open', 0, 1) === 1 ? 0 : 1)],
};

export const PROFILES: Record<Eep, Profile> = {
  'A5-02-05': temperature,
  'A5-04-01': temperatureHumidity,
  'A5-12-01': electricityMeter,
  'D5-00-01': contact,
};

export function isTeachIn(payload: readonly number[]): boolean {
  return (payload.at(-1)! & LRN_BIT) === 0;
}

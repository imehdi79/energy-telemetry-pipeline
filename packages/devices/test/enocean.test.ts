import { describe, expect, it } from 'vitest';
import { decodeTelegram, encodeTelegram, enoceanDeviceId } from '../src/index.js';
import { crc8 } from '../src/enocean/crc8.js';

/*
 * Sender 0181a3f2, status 00, optional data 01 ffffffff 46 00. The checksums were worked out apart from
 * this code; the header checksums EB (10 data bytes) and 7A (7 data bytes) are the ones every ESP3 gateway
 * sends for these two telegram types.
 */
const VECTORS = {
  temperature: '55000a0701eba500007f080181a3f20001ffffffff46008b',
  temperatureHumidity: '55000a0701eba5007d7d0a0181a3f20001ffffffff460095',
  humidityOnly: '55000a0701eba5007d00080181a3f20001ffffffff46009e',
  energy: '55000a0701eba5003039090181a3f20001ffffffff460003',
  energyTariff1: '55000a0701eba5003039190181a3f20001ffffffff46007c',
  power: '55000a0701eba50005dc0c0181a3f20001ffffffff4600bf',
  contactOpen: '55000707017ad5080181a3f20001ffffffff4600b2',
  contactClosed: '55000707017ad5090181a3f20001ffffffff460026',
  teachIn1bs: '55000707017ad5000181a3f20001ffffffff46000e',
  teachIn4bs: '55000a0701eba500007f000181a3f20001ffffffff460037',
  otherPacketType: '550007070273d5090181a3f20001ffffffff460026',
  humidityOutOfScale: '55000a0701eba500fb7d0a0181a3f20001ffffffff460023',
};
const senderId = '0181a3f2';

describe('crc8', () => {
  it('has the check value of CRC-8 with polynomial 0x07', () => {
    expect(crc8([...'123456789'].map((c) => c.charCodeAt(0)))).toBe(0xf4);
  });
});

describe('decodeTelegram', () => {
  it.each([
    // DB1 = 0x7F: (255 - 127) / 255 * 40 = 20.08
    ['A5-02-05', VECTORS.temperature, 'environment_sensor', { temperature_c: 20.08 }],
    // 0x7D = 125, half of 250
    ['A5-04-01', VECTORS.temperatureHumidity, 'environment_sensor', { humidity_pct: 50, temperature_c: 20 }],
    ['A5-04-01', VECTORS.humidityOnly, 'environment_sensor', { humidity_pct: 50 }],
    // 0x003039 = 12345, divisor 10
    ['A5-12-01', VECTORS.energy, 'sub_meter', { sub_meter_energy_kwh: 1234.5 }],
    // 0x0005DC = 1500, divisor 1
    ['A5-12-01', VECTORS.power, 'sub_meter', { sub_meter_power_w: 1500 }],
    ['D5-00-01', VECTORS.contactOpen, 'environment_sensor', { contact_open: 1 }],
    ['D5-00-01', VECTORS.contactClosed, 'environment_sensor', { contact_open: 0 }],
  ] as const)('reads %s from %s', (eep, hex, type, metrics) => {
    expect(decodeTelegram(hex, eep)).toEqual({ ok: true, senderId, type, metrics });
    expect(decodeTelegram(hex.toUpperCase(), eep)).toEqual({ ok: true, senderId, type, metrics });
  });

  it.each([
    ['teach-in, 1BS', VECTORS.teachIn1bs, 'D5-00-01', /teach-in/],
    ['teach-in, 4BS', VECTORS.teachIn4bs, 'A5-02-05', /teach-in/],
    ['RORG of another profile', VECTORS.contactOpen, 'A5-02-05', /RORG 0xD5 does not match EEP A5-02-05/],
    ['another packet type', VECTORS.otherPacketType, 'D5-00-01', /packet type 2/],
    ['a value outside the scale', VECTORS.humidityOutOfScale, 'A5-04-01', /humidity byte 251/],
    ['a tariff other than 0', VECTORS.energyTariff1, 'A5-12-01', /tariff 1 is not supported/],
    ['a wrong header checksum', VECTORS.temperature.replace('01eb', '01ea'), 'A5-02-05', /header CRC/],
    ['a wrong data checksum', VECTORS.temperature.replace(/8b$/, '8c'), 'A5-02-05', /data CRC/],
    ['a flipped payload bit', VECTORS.temperature.replace('7f08', '7e08'), 'A5-02-05', /data CRC/],
    ['a cut-off packet', VECTORS.temperature.slice(0, -4), 'A5-02-05', /length is 22 bytes.*announces 24/],
    ['only a sync byte', '55', 'A5-02-05', /too short/],
    ['trailing bytes', `${VECTORS.temperature}00`, 'A5-02-05', /length/],
    ['no sync byte', VECTORS.temperature.replace(/^55/, '54'), 'A5-02-05', /sync/],
    ['half a byte', VECTORS.temperature.slice(1), 'A5-02-05', /hex/],
    ['something else', 'not hex!', 'A5-02-05', /hex/],
    ['nothing', '', 'A5-02-05', /hex/],
  ] as const)('refuses %s', (_name, hex, eep, error) => {
    expect(decodeTelegram(hex, eep)).toEqual({ ok: false, error: expect.stringMatching(error) });
  });

  it('notices every single flipped bit', () => {
    const bytes = VECTORS.energy.match(/../g)!.map((byte) => Number.parseInt(byte, 16));
    for (let bit = 0; bit < bytes.length * 8; bit++) {
      const damaged = bytes.map((byte, i) => (i === bit >> 3 ? byte ^ (1 << (bit & 7)) : byte));
      const hex = damaged.map((byte) => byte.toString(16).padStart(2, '0')).join('');
      expect(decodeTelegram(hex, 'A5-12-01').ok, `bit ${bit}`).toBe(false);
    }
  });
});

describe('encodeTelegram', () => {
  it.each([
    ['A5-02-05', { temperature_c: 20.08 }, VECTORS.temperature],
    ['A5-04-01', { humidity_pct: 50, temperature_c: 20 }, VECTORS.temperatureHumidity],
    ['A5-04-01', { humidity_pct: 50 }, VECTORS.humidityOnly],
    ['D5-00-01', { contact_open: 1 }, VECTORS.contactOpen],
    ['D5-00-01', { contact_open: 0 }, VECTORS.contactClosed],
  ] as const)('builds the known %s packet', (eep, metrics, hex) => {
    expect(encodeTelegram({ eep, senderId, metrics })).toBe(hex);
  });

  /** Half a quantisation step, plus what rounding the decoded value adds. */
  it.each([
    ['A5-02-05', 'temperature_c', 0, 40, 40 / 255 / 2 + 0.005],
    ['A5-04-01', 'humidity_pct', 0, 100, 0.2 + 0.05],
    ['A5-12-01', 'sub_meter_energy_kwh', 0, 16_777, 0.0005],
    ['A5-12-01', 'sub_meter_energy_kwh', 16_778, 167_772, 0.005],
    ['A5-12-01', 'sub_meter_energy_kwh', 1_677_722, 16_777_215, 0.5],
    ['A5-12-01', 'sub_meter_power_w', 0, 16_777, 0.0005],
  ] as const)('keeps %s %s within half a step (%d to %d)', (eep, metric, min, max, tolerance) => {
    for (let i = 0; i <= 500; i++) {
      const value = min + ((max - min) * i) / 500;
      const decoded = decodeTelegram(encodeTelegram({ eep, senderId, metrics: { [metric]: value } }), eep);
      if (!decoded.ok) throw new Error(decoded.error);
      expect(Math.abs(decoded.metrics[metric]! - value)).toBeLessThanOrEqual(tolerance + 1e-9);
    }
  });

  it('refuses values the profile cannot carry', () => {
    const encode = (eep: Parameters<typeof decodeTelegram>[1], metrics: object) => () =>
      encodeTelegram({ eep, senderId, metrics });
    expect(encode('A5-02-05', { temperature_c: -1 })).toThrow(/outside 0..40/);
    expect(encode('A5-02-05', {})).toThrow(/required/);
    expect(encode('A5-12-01', { sub_meter_power_w: -200 })).toThrow(/outside/);
    expect(encode('A5-12-01', { sub_meter_power_w: 1, sub_meter_energy_kwh: 1 })).toThrow(/either/);
    expect(() => encodeTelegram({ eep: 'D5-00-01', senderId: '12', metrics: { contact_open: 1 } })).toThrow(
      /8 hex digits/,
    );
  });
});

it('derives the device id from the sender id', () => {
  expect(enoceanDeviceId('0181A3F2')).toBe('eo-0181a3f2');
});

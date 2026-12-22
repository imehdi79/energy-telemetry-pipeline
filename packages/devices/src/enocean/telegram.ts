import type { DeviceType, Eep } from '@etp/contracts';
import type { Metrics } from '../types.js';
import { fromHex, toHex } from './bytes.js';
import { buildPacket, parsePacket } from './esp3.js';
import { isTeachIn, PROFILES } from './profiles.js';

export type DecodedTelegram =
  { ok: true; senderId: string; type: DeviceType; metrics: Metrics } | { ok: false; error: string };

const byteName = (byte: number) => `0x${byte.toString(16).padStart(2, '0').toUpperCase()}`;

/** Reads one ESP3 packet. Never throws: whatever arrives by radio is untrusted input. */
export function decodeTelegram(hex: string, eep: Eep): DecodedTelegram {
  const bytes = fromHex(hex);
  if (!bytes) return { ok: false, error: 'not a hex string' };

  const packet = parsePacket(bytes);
  if (!packet.ok) return packet;

  const { rorg, payload, senderId } = packet.value;
  const profile = PROFILES[eep];
  if (rorg !== profile.rorg) {
    return {
      ok: false,
      error: `RORG ${byteName(rorg)} does not match EEP ${eep} (${byteName(profile.rorg)})`,
    };
  }
  if (payload.length !== profile.payloadLength) {
    return { ok: false, error: `EEP ${eep} has ${profile.payloadLength} data bytes, got ${payload.length}` };
  }
  if (isTeachIn(payload)) return { ok: false, error: 'teach-in telegram carries no reading' };

  const metrics = profile.decode(payload);
  if (!metrics.ok) return metrics;
  return { ok: true, senderId: toHex(senderId), type: profile.type, metrics: metrics.value };
}

export interface TelegramInput {
  eep: Eep;
  /** 8 hex digits. */
  senderId: string;
  metrics: Metrics;
}

/** Builds the packet a gateway would forward. Throws a RangeError for values the profile cannot carry. */
export function encodeTelegram({ eep, senderId, metrics }: TelegramInput): string {
  const sender = fromHex(senderId);
  if (sender?.length !== 4) throw new RangeError(`sender id must be 8 hex digits, got "${senderId}"`);
  const profile = PROFILES[eep];
  return toHex(
    buildPacket({ rorg: profile.rorg, payload: profile.encode(metrics), senderId: sender, status: 0 }),
  );
}

/** The device id used everywhere behind the gateway. */
export function enoceanDeviceId(senderId: string): string {
  return `eo-${senderId.toLowerCase()}`;
}

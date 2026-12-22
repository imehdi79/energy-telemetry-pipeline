import { crc8 } from './crc8.js';

const SYNC = 0x55;
const HEADER_LENGTH = 4;
/** Sync byte, header, header CRC. */
const PREFIX_LENGTH = 1 + HEADER_LENGTH + 1;
const RADIO_ERP1 = 0x01;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export interface RadioTelegram {
  rorg: number;
  /** Data bytes in transmission order: the highest data byte (DB3 for 4BS) first. */
  payload: number[];
  senderId: number[];
  status: number;
}

/** What a gateway adds to a received telegram: 1 subtelegram, broadcast, -70 dBm, not encrypted. */
const RECEIVED_OPTIONAL_DATA = [0x01, 0xff, 0xff, 0xff, 0xff, 0x46, 0x00];

export function buildPacket({ rorg, payload, senderId, status }: RadioTelegram): number[] {
  const data = [rorg, ...payload, ...senderId, status];
  const header = [data.length >> 8, data.length & 0xff, RECEIVED_OPTIONAL_DATA.length, RADIO_ERP1];
  const body = [...data, ...RECEIVED_OPTIONAL_DATA];
  return [SYNC, ...header, crc8(header), ...body, crc8(body)];
}

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

export function parsePacket(bytes: readonly number[]): Parsed<RadioTelegram> {
  if (bytes.length < PREFIX_LENGTH) return fail(`packet too short: ${bytes.length} bytes`);
  if (bytes[0] !== SYNC) return fail('sync byte 0x55 missing');

  const header = bytes.slice(1, 1 + HEADER_LENGTH);
  if (crc8(header) !== bytes[PREFIX_LENGTH - 1]) return fail('header CRC mismatch');

  const dataLength = header[0]! * 256 + header[1]!;
  const optionalLength = header[2]!;
  const packetType = header[3]!;
  const expected = PREFIX_LENGTH + dataLength + optionalLength + 1;
  if (bytes.length !== expected) {
    return fail(`packet length is ${bytes.length} bytes, header announces ${expected}`);
  }

  const body = bytes.slice(PREFIX_LENGTH, -1);
  if (crc8(body) !== bytes.at(-1)) return fail('data CRC mismatch');
  if (packetType !== RADIO_ERP1) return fail(`packet type ${packetType} is not RADIO_ERP1`);

  const data = body.slice(0, dataLength);
  // RORG, at least one payload byte, four sender bytes, status.
  if (data.length < 7) return fail(`radio telegram too short: ${data.length} bytes`);
  return {
    ok: true,
    value: {
      rorg: data[0]!,
      payload: data.slice(1, -5),
      senderId: data.slice(-5, -1),
      status: data.at(-1)!,
    },
  };
}

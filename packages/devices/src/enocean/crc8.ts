const POLYNOMIAL = 0x07;

const TABLE = Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = crc & 0x80 ? ((crc << 1) ^ POLYNOMIAL) & 0xff : (crc << 1) & 0xff;
  return crc;
});

/** CRC8 as ESP3 defines it: x^8 + x^2 + x + 1, start value 0, no final XOR. */
export function crc8(bytes: readonly number[]): number {
  return bytes.reduce((crc, byte) => TABLE[crc ^ byte]!, 0);
}

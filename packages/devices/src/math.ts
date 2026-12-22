export function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  // Adding zero turns -0 into 0, which would otherwise not survive a JSON round trip.
  return Math.round(value * factor) / factor + 0;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** A bell-shaped bump of height 1 around `centre`. */
export function bump(x: number, centre: number, width: number): number {
  return Math.exp(-(((x - centre) / width) ** 2) / 2);
}

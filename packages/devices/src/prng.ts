/** Small non-cryptographic generators. Same seed, same fleet: runs can be repeated exactly. */

function mix(value: number): number {
  let h = value | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** FNV-1a: derives independent seeds from names, for example `seedFrom(1, 'ulm', 'clouds')`. */
export function seedFrom(...parts: Array<string | number>): number {
  let h = 0x811c9dc5;
  for (const char of parts.join('/')) h = Math.imul(h ^ char.codePointAt(0)!, 0x01000193);
  return mix(h);
}

/** Uniform in [0, 1) for a seed and an integer position. Has no state, so any moment can be asked for. */
export function hash01(seed: number, position: number): number {
  const high = Math.floor(position / 0x1_0000_0000);
  return mix(mix(seed ^ Math.imul(position, 0x9e3779b1)) + high) / 0x1_0000_0000;
}

/** Continuous noise in [-1, 1]: random values at the integers, blended smoothly in between. */
export function smoothNoise(seed: number, x: number): number {
  const left = Math.floor(x);
  const t = x - left;
  const blend = t * t * (3 - 2 * t);
  return 2 * (hash01(seed, left) * (1 - blend) + hash01(seed, left + 1) * blend) - 1;
}

export function between(seed: number, position: number, min: number, max: number): number {
  return min + hash01(seed, position) * (max - min);
}

/** mulberry32: a sequence of uniform numbers in [0, 1). */
export function createRandom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

type Scale = (value: number) => number;

/**
 * Splits a series where data is missing. A gap longer than `maxGap` breaks the line: joining the ends would
 * claim values that nobody measured.
 */
export function segments(
  times: readonly number[],
  values: readonly (number | null)[],
  maxGap: number,
): number[][] {
  const result: number[][] = [];
  let current: number[] = [];
  let previous = -Infinity;
  times.forEach((time, index) => {
    if (values[index] === null || values[index] === undefined) return;
    if (current.length > 0 && time - previous > maxGap) {
      result.push(current);
      current = [];
    }
    current.push(index);
    previous = time;
  });
  if (current.length > 0) result.push(current);
  return result;
}

const round = (value: number): number => Math.round(value * 10) / 10;

export function linePath(
  parts: number[][],
  times: readonly number[],
  values: readonly (number | null)[],
  x: Scale,
  y: Scale,
): string {
  return parts
    .map((part) => {
      const points = part.map((index) => `${round(x(times[index]!))} ${round(y(values[index]!))}`);
      // A single point has no length; a tiny stroke with round caps makes it visible as a dot.
      return points.length === 1 ? `M${points[0]}h0.1` : `M${points.join('L')}`;
    })
    .join('');
}

export function bandPath(
  parts: number[][],
  times: readonly number[],
  low: readonly number[],
  high: readonly number[],
  x: Scale,
  y: Scale,
): string {
  return parts
    .filter((part) => part.length > 1)
    .map((part) => {
      const top = part.map((index) => `${round(x(times[index]!))} ${round(y(high[index]!))}`);
      const bottom = part.map((index) => `${round(x(times[index]!))} ${round(y(low[index]!))}`).reverse();
      return `M${top.join('L')}L${bottom.join('L')}Z`;
    })
    .join('');
}

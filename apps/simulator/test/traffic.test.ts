import { createFleet } from '@etp/devices';
import { describe, expect, it } from 'vitest';
import { createTraffic } from '../src/run/traffic.js';

const START = Date.parse('2026-10-05T10:00:00Z');

describe('traffic', () => {
  it('mixes in the requested share of each kind and loses nothing', () => {
    const fleet = createFleet();
    const traffic = createTraffic({ seed: 1, duplicates: 0.05, late: 0.03, malformed: 0.02 });
    const sent = Array.from({ length: 1_000 }, (_, i) => {
      const now = START + i * 5_000;
      return traffic.next(fleet.tick(new Date(now)), now);
    }).flat();
    sent.push(...traffic.flush());

    const share = (kind: string) => sent.filter((m) => m.kind === kind).length / 55_000;
    expect(share('duplicate')).toBeCloseTo(0.05, 2);
    expect(share('late')).toBeCloseTo(0.03, 2);
    expect(share('malformed')).toBeCloseTo(0.02, 2);
    expect(share('normal') + share('late') + share('malformed')).toBe(1);
  });

  it('sends a late message with its original time', () => {
    const fleet = createFleet();
    const traffic = createTraffic({ seed: 1, duplicates: 0, late: 1, malformed: 0 });
    expect(traffic.next(fleet.tick(new Date(START)), START)).toEqual([]);
    const later = traffic.next([], START + 120_000);
    expect(later).toHaveLength(55);
    expect(later.every((m) => m.kind === 'late' && m.payload.includes('2026-10-05T10:00:00.000Z'))).toBe(
      true,
    );
    expect(traffic.flush()).toEqual([]);
  });
});

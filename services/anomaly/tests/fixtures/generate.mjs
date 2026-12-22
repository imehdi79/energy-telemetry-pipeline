// Writes the simulator fixture of the detector tests: `pnpm build`, then `node generate.mjs`.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createFleet, DEFAULT_SITES } from '../../../../packages/devices/dist/index.js';

const START = Date.UTC(2026, 3, 14, 8);
const INTERVAL_MS = 10_000;
const TICKS = (4 * 3_600_000) / INTERVAL_MS;
/** Tick at which a fault is requested; it starts as soon as some device can show it. */
const FAULTS = { 200: 'spike', 400: 'low_cop', 600: 'flatline', 900: 'grid_frequency', 1100: 'spike' };

const fleet = createFleet({ seed: 7, sites: DEFAULT_SITES.slice(0, 1) });
const lines = [];
for (let tick = 0; tick < TICKS; tick++) {
  if (FAULTS[tick]) fleet.inject(FAULTS[tick]);
  for (const { reading, anomaly } of fleet.tick(new Date(START + tick * INTERVAL_MS))) {
    const { v, siteId, deviceId, source, ts, metrics } = reading;
    lines.push(
      JSON.stringify({ v, siteId, deviceId, source, ts, metrics, ...(anomaly && { injected: anomaly }) }),
    );
  }
}
writeFileSync(new URL('simulator.jsonl.gz', import.meta.url), gzipSync(lines.join('\n'), { level: 9 }));

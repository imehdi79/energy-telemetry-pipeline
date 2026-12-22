import type { DeviceDto, Metric } from '@etp/contracts';

export interface PowerNow {
  /** Net power at the grid connection. Negative means feeding in. */
  gridW: number;
  solarW: number;
  heatPumpW: number;
  evW: number;
}

/** Sub-meters are missing on purpose: the meter at the grid connection already includes them. */
const POWER_METRICS: [Metric, keyof PowerNow][] = [
  ['active_power_w', 'gridW'],
  ['pv_power_w', 'solarW'],
  ['electrical_power_w', 'heatPumpW'],
  ['charging_power_w', 'evW'],
];

/** False for sensors and sub-meters, which say nothing about the power of a site. */
export function hasCurrentPower({ online, latest }: DeviceDto): boolean {
  return online && POWER_METRICS.some(([metric]) => latest[metric] !== undefined);
}

/** Offline devices are left out: their last value says nothing about the present. */
export function sumPower(devices: DeviceDto[]): PowerNow {
  const total: PowerNow = { gridW: 0, solarW: 0, heatPumpW: 0, evW: 0 };
  for (const device of devices) {
    if (!device.online) continue;
    for (const [metric, field] of POWER_METRICS) total[field] += device.latest[metric]?.value ?? 0;
  }
  return total;
}

export interface PowerBalance {
  supply: { solarW: number; fromGridW: number; totalW: number };
  use: { heatPumpW: number; evW: number; toGridW: number; otherW: number; totalW: number };
}

/**
 * What comes in has to go somewhere, so the part no device measures is the remainder. Devices report at
 * different moments, which can push the remainder slightly below zero; it is then shown as zero.
 */
export function balance(power: PowerNow): PowerBalance {
  const solarW = Math.max(0, power.solarW);
  const fromGridW = Math.max(0, power.gridW);
  const toGridW = Math.max(0, -power.gridW);
  const supplyW = solarW + fromGridW;
  const measuredW = power.heatPumpW + power.evW + toGridW;
  const otherW = Math.max(0, supplyW - measuredW);
  return {
    supply: { solarW, fromGridW, totalW: supplyW },
    use: { heatPumpW: power.heatPumpW, evW: power.evW, toGridW, otherW, totalW: measuredW + otherW },
  };
}

export interface SiteSummary {
  siteId: string;
  devices: number;
  online: number;
  power: PowerNow;
}

export function summariseSites(devices: DeviceDto[]): SiteSummary[] {
  const bySite = Map.groupBy(devices, (device) => device.siteId);
  return [...bySite]
    .map(([siteId, members]) => ({
      siteId,
      devices: members.length,
      online: members.filter((device) => device.online).length,
      power: sumPower(members),
    }))
    .sort((a, b) => a.siteId.localeCompare(b.siteId));
}

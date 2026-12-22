import { onlineWithinMs } from '@etp/contracts';
import type { AnomalyEvent, AnomalyKind, DeviceDto, Metric } from '@etp/contracts';
import type { LiveDevice } from './live-store';

export function mergeDevice(device: DeviceDto, live: LiveDevice | undefined, now: number): DeviceDto {
  const latest: DeviceDto['latest'] = { ...device.latest };
  for (const [metric, reading] of Object.entries(live?.latest ?? {}) as [
    Metric,
    { value: number; ts: string },
  ][]) {
    const known = latest[metric];
    if (!known || known.ts < reading.ts) latest[metric] = reading;
  }
  const lastSeen = live && live.lastSeen > device.lastSeen ? live.lastSeen : device.lastSeen;
  return { ...device, latest, lastSeen, online: now - Date.parse(lastSeen) < onlineWithinMs(device.source) };
}

export function mergeAnomalies(
  listed: AnomalyEvent[],
  live: AnomalyEvent[],
  filter: { deviceId?: string | undefined; kind?: AnomalyKind | undefined },
): AnomalyEvent[] {
  const byId = new Map(listed.map((anomaly) => [anomaly.id, anomaly]));
  for (const anomaly of live) {
    if (filter.deviceId && anomaly.deviceId !== filter.deviceId) continue;
    if (filter.kind && anomaly.kind !== filter.kind) continue;
    byId.set(anomaly.id, anomaly);
  }
  return [...byId.values()].sort((a, b) => b.ts.localeCompare(a.ts));
}

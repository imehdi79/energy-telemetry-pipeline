import { DEVICE_METRICS, METRICS } from '@etp/contracts';
import type {
  AnomalyEvent,
  DeviceDto,
  FleetPowerDto,
  FleetPowerPoint,
  Metric,
  ReadingEvent,
  SeriesDto,
} from '@etp/contracts';
import type { DeviceInfo } from '@etp/devices';
import type { AnomalyQuery, TimeRange } from '../source';
import { DAY_MS, SeriesHistory } from './history';

const ONLINE_WITHIN_MS = 120_000;

interface StoredDevice {
  dto: Omit<DeviceDto, 'online'>;
  history: Map<Metric, SeriesHistory>;
}

const POWER_FIELDS = {
  active_power_w: 'gridW',
  pv_power_w: 'solarW',
  electrical_power_w: 'heatPumpW',
  charging_power_w: 'evW',
} as const satisfies Partial<Record<Metric, keyof FleetPowerPoint>>;

/** As the API does it: minutes up to a day, hours beyond. The slack covers a window that is a day long. */
const resolutionFor = ({ from, to }: TimeRange): '1m' | '1h' => (to - from <= DAY_MS + 1000 ? '1m' : '1h');

/** Takes the place of the database: the same questions, answered from memory. */
export class DemoStore {
  private readonly devices = new Map<string, StoredDevice>();
  private readonly found: AnomalyEvent[] = [];

  constructor(infos: readonly DeviceInfo[]) {
    for (const { deviceId, siteId, type, kind } of infos) {
      const dto = { deviceId, siteId, type, source: kind, firstSeen: '', lastSeen: '', latest: {} };
      this.devices.set(deviceId, { dto, history: new Map() });
    }
  }

  addReading({ deviceId, ts, metrics }: ReadingEvent): void {
    const device = this.devices.get(deviceId);
    if (!device) return;
    const time = Date.parse(ts);
    const { dto, history } = device;
    dto.firstSeen ||= ts;
    dto.lastSeen = ts;
    dto.latest = { ...dto.latest };
    for (const [metric, value] of Object.entries(metrics) as [Metric, number][]) {
      dto.latest[metric] = { value, ts };
      let series = history.get(metric);
      if (!series) history.set(metric, (series = new SeriesHistory()));
      series.add(time, value);
    }
  }

  addAnomaly(anomaly: AnomalyEvent): void {
    this.found.unshift(anomaly);
  }

  listDevices(now: number): DeviceDto[] {
    return [...this.devices.values()].map(({ dto }) => ({
      ...dto,
      online: now - Date.parse(dto.lastSeen) < ONLINE_WITHIN_MS,
    }));
  }

  series(deviceId: string, metric: Metric, range: TimeRange): SeriesDto | undefined {
    const device = this.devices.get(deviceId);
    if (!device || !DEVICE_METRICS[device.dto.type].includes(metric)) return undefined;
    const resolution = resolutionFor(range);
    const points = device.history.get(metric)?.at(resolution).points(range.from, range.to) ?? [];
    return { deviceId, metric, unit: METRICS[metric].unit, resolution, points };
  }

  fleetPower(range: TimeRange, siteId?: string): FleetPowerDto {
    const resolution = resolutionFor(range);
    const buckets = new Map<number, Omit<FleetPowerPoint, 'ts'>>();
    for (const { dto, history } of this.devices.values()) {
      if (siteId && dto.siteId !== siteId) continue;
      for (const [metric, field] of Object.entries(POWER_FIELDS) as [
        keyof typeof POWER_FIELDS,
        (typeof POWER_FIELDS)[keyof typeof POWER_FIELDS],
      ][]) {
        history
          .get(metric)
          ?.at(resolution)
          .forEach(range.from, range.to, (time, average) => {
            let bucket = buckets.get(time);
            if (!bucket) buckets.set(time, (bucket = { gridW: 0, solarW: 0, heatPumpW: 0, evW: 0 }));
            bucket[field] += average;
          });
      }
    }
    const points = [...buckets]
      .sort(([a], [b]) => a - b)
      .map(([time, power]) => ({ ts: new Date(time).toISOString(), ...power }));
    return { resolution, points };
  }

  anomalies({ deviceId, kind, limit = 100 }: AnomalyQuery): AnomalyEvent[] {
    return this.found
      .filter((anomaly) => (!deviceId || anomaly.deviceId === deviceId) && (!kind || anomaly.kind === kind))
      .slice(0, limit);
  }
}

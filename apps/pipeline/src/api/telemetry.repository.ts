import { Inject, Injectable } from '@nestjs/common';
import { METRICS } from '@etp/contracts';
import type {
  AnomalyEvent,
  DeviceDto,
  FleetPowerPoint,
  Metric,
  Resolution,
  SeriesDto,
  SeriesPoint,
} from '@etp/contracts';
import { Database } from '../database/database.js';
import {
  anomaliesQuery,
  deviceQuery,
  devicesQuery,
  fleetPowerQuery,
  seriesQuery,
  WRITER_STATUS_QUERY,
} from './queries.js';
import type { AnomaliesQuery, DevicesQuery, TimeRange } from './schemas.js';

const ONLINE_WITHIN_MS = 2 * 60 * 1_000;

/** Rows carry `Date` where the DTOs carry text. */
type Dated<T, Keys extends keyof T> = Omit<T, Keys> & Record<Keys, Date>;

interface DeviceRow extends Dated<Omit<DeviceDto, 'online' | 'latest'>, 'firstSeen' | 'lastSeen'> {
  latest: { metric: Metric; value: number; epoch: number }[];
}

export interface WriterStatus {
  stored: number;
  duplicates: number;
  ratePerSecond: number;
  endToEndP95Ms: number | null;
}

@Injectable()
export class TelemetryRepository {
  constructor(@Inject(Database) private readonly database: Database) {}

  async devices(filter: DevicesQuery): Promise<DeviceDto[]> {
    const rows = await this.database.rows<DeviceRow>(devicesQuery(filter));
    const now = Date.now();
    return rows.map((row) => toDevice(row, now));
  }

  async device(deviceId: string): Promise<DeviceDto | undefined> {
    const [row] = await this.database.rows<DeviceRow>(deviceQuery(deviceId));
    return row && toDevice(row, Date.now());
  }

  async series(
    deviceId: string,
    metric: Metric,
    resolution: Resolution,
    range: TimeRange,
  ): Promise<SeriesDto> {
    const rows = await this.database.rows<Dated<SeriesPoint, 'ts'>>(
      seriesQuery(deviceId, metric, resolution, range),
    );
    const points = rows.map((row) => ({ ...row, ts: row.ts.toISOString() }));
    return { deviceId, metric, unit: METRICS[metric].unit, resolution, points };
  }

  async fleetPower(resolution: '1m' | '1h', range: TimeRange, siteId?: string): Promise<FleetPowerPoint[]> {
    const rows = await this.database.rows<Dated<FleetPowerPoint, 'ts'>>(
      fleetPowerQuery(resolution, range, siteId),
    );
    return rows.map((row) => ({ ...row, ts: row.ts.toISOString() }));
  }

  async anomalies(filter: AnomaliesQuery): Promise<AnomalyEvent[]> {
    const rows = await this.database.rows<Dated<AnomalyEvent, 'ts' | 'detectedAt'>>(anomaliesQuery(filter));
    return rows.map((row) => ({
      ...row,
      v: 1,
      ts: row.ts.toISOString(),
      detectedAt: row.detectedAt.toISOString(),
    }));
  }

  async writerStatus(): Promise<WriterStatus> {
    const [status] = await this.database.rows<WriterStatus & { [column: string]: unknown }>(
      WRITER_STATUS_QUERY,
    );
    return status ?? { stored: 0, duplicates: 0, ratePerSecond: 0, endToEndP95Ms: null };
  }
}

function toDevice({ latest, firstSeen, lastSeen, ...device }: DeviceRow, now: number): DeviceDto {
  return {
    ...device,
    firstSeen: firstSeen.toISOString(),
    lastSeen: lastSeen.toISOString(),
    online: now - lastSeen.getTime() <= ONLINE_WITHIN_MS,
    latest: Object.fromEntries(
      latest.map(({ metric, value, epoch }) => [
        metric,
        { value, ts: new Date(Math.round(epoch * 1_000)).toISOString() },
      ]),
    ),
  };
}

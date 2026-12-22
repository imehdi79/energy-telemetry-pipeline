import type {
  AnomalyEvent,
  AnomalyKind,
  DeviceDto,
  FleetPowerDto,
  Metric,
  PipelineStatusDto,
  ReadingEvent,
  SeriesDto,
} from '@etp/contracts';

export interface TimeRange {
  from: number;
  to: number;
}

export interface AnomalyQuery {
  deviceId?: string;
  kind?: AnomalyKind;
  limit?: number;
}

export type StreamStatus =
  { state: 'connecting' } | { state: 'open' } | { state: 'retrying'; attempt: number; retryAt: number };

export interface StreamHandlers {
  onReadings(events: ReadingEvent[]): void;
  onAnomaly(event: AnomalyEvent): void;
  onPipeline(status: PipelineStatusDto): void;
  onStatus(status: StreamStatus): void;
}

/** Everything the views know about where the data comes from. */
export interface DataSource {
  readonly kind: 'api' | 'demo';
  devices(signal?: AbortSignal): Promise<DeviceDto[]>;
  device(deviceId: string, signal?: AbortSignal): Promise<DeviceDto>;
  readings(deviceId: string, metric: Metric, range: TimeRange, signal?: AbortSignal): Promise<SeriesDto>;
  fleetPower(range: TimeRange, siteId?: string, signal?: AbortSignal): Promise<FleetPowerDto>;
  anomalies(query: AnomalyQuery, signal?: AbortSignal): Promise<AnomalyEvent[]>;
  pipeline(signal?: AbortSignal): Promise<PipelineStatusDto>;
  /** Starts the live stream. Call the returned function to stop it. */
  subscribe(handlers: StreamHandlers): () => void;
}

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'RequestError';
  }
}

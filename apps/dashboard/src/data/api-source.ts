import type {
  AnomalyEvent,
  DeviceDto,
  FleetPowerDto,
  Metric,
  PipelineStatusDto,
  SeriesDto,
  StreamEvents,
} from '@etp/contracts';
import { openStream } from './event-stream';
import { RequestError } from './source';
import type { AnomalyQuery, DataSource, StreamHandlers, TimeRange } from './source';

type Query = Record<string, string | number | undefined>;

export function buildUrl(base: string, path: string, query: Query = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const search = params.toString();
  return `${base}${path}${search ? `?${search}` : ''}`;
}

/** The API answers errors with application/problem+json; a proxy in front of it may answer with HTML. */
async function errorMessage(response: Response): Promise<string> {
  try {
    const problem = (await response.json()) as { detail?: unknown; title?: unknown };
    if (typeof problem.detail === 'string') return problem.detail;
    if (typeof problem.title === 'string') return problem.title;
  } catch {
    // Not JSON: fall through to the status code.
  }
  return `The API answered with status ${response.status}.`;
}

const iso = (range: TimeRange) => ({
  from: new Date(range.from).toISOString(),
  to: new Date(range.to).toISOString(),
});

export class ApiDataSource implements DataSource {
  readonly kind = 'api';

  constructor(private readonly base = '/api') {}

  devices(signal?: AbortSignal): Promise<DeviceDto[]> {
    return this.get('/devices', {}, signal);
  }

  device(deviceId: string, signal?: AbortSignal): Promise<DeviceDto> {
    return this.get(`/devices/${encodeURIComponent(deviceId)}`, {}, signal);
  }

  readings(deviceId: string, metric: Metric, range: TimeRange, signal?: AbortSignal): Promise<SeriesDto> {
    return this.get(`/devices/${encodeURIComponent(deviceId)}/readings`, { metric, ...iso(range) }, signal);
  }

  fleetPower(range: TimeRange, siteId?: string, signal?: AbortSignal): Promise<FleetPowerDto> {
    return this.get('/fleet/power', { ...iso(range), siteId }, signal);
  }

  anomalies(query: AnomalyQuery, signal?: AbortSignal): Promise<AnomalyEvent[]> {
    return this.get('/anomalies', { ...query }, signal);
  }

  pipeline(signal?: AbortSignal): Promise<PipelineStatusDto> {
    return this.get('/pipeline', {}, signal);
  }

  subscribe(handlers: StreamHandlers): () => void {
    return openStream(`${this.base}/stream`, {
      onStatus: handlers.onStatus,
      events: {
        readings: (data) => handlers.onReadings(data as StreamEvents['readings']),
        anomaly: (data) => handlers.onAnomaly(data as StreamEvents['anomaly']),
        pipeline: (data) => handlers.onPipeline(data as StreamEvents['pipeline']),
      },
    });
  }

  private async get<T>(path: string, query: Query, signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
      response = await fetch(buildUrl(this.base, path, query), { signal: signal ?? null });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new RequestError('The API cannot be reached.', null);
    }
    if (!response.ok) throw new RequestError(await errorMessage(response), response.status);
    return (await response.json()) as T;
  }
}

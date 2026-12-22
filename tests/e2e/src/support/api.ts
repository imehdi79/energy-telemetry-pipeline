import type { AnomalyEvent, DeviceDto, PipelineStatusDto, SeriesDto } from '@etp/contracts';
import { settings } from './settings.js';

async function get<T>(path: string, query: Record<string, string> = {}): Promise<T> {
  const url = new URL(path, settings.apiUrl);
  url.search = new URLSearchParams(query).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`GET ${url} answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as T;
}

export const api = {
  devices: (siteId: string) => get<DeviceDto[]>('/api/devices', { siteId }),
  rawSeries: (deviceId: string, metric: string, from: string, to: string) =>
    get<SeriesDto>(`/api/devices/${deviceId}/readings`, { metric, from, to, resolution: 'raw' }),
  anomalies: (deviceId: string) => get<AnomalyEvent[]>('/api/anomalies', { deviceId }),
  pipeline: () => get<PipelineStatusDto>('/api/pipeline'),
};

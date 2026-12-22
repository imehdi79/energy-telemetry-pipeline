import type { AnomalyEvent, DeviceDto, Metric } from '@etp/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo } from 'react';
import { RequestError } from '../data/source';
import type { AnomalyQuery, DataSource, TimeRange } from '../data/source';
import { useNow } from '../lib/use-now';
import { useLiveStore } from './live-store';
import type { LiveDevice } from './live-store';
import { mergeAnomalies, mergeDevice } from './merge';

const SourceContext = createContext<DataSource | null>(null);
export const DataSourceProvider = SourceContext.Provider;

export function useDataSource(): DataSource {
  const source = useContext(SourceContext);
  if (!source) throw new Error('DataSourceProvider is missing');
  return source;
}

const NO_DEVICES: DeviceDto[] = [];
const NO_ANOMALIES: AnomalyEvent[] = [];
const NOT_LIVE: LiveDevice | undefined = undefined;

/** All devices with their live values merged in. */
export function useDevices() {
  const source = useDataSource();
  const live = useLiveStore((state) => state.devices);
  const now = useNow(5000);
  const query = useQuery({
    queryKey: ['devices'],
    queryFn: ({ signal }) => source.devices(signal),
    refetchInterval: 60_000,
  });
  const listed = query.data ?? NO_DEVICES;
  const devices = useMemo(
    () => listed.map((device) => mergeDevice(device, live[device.deviceId], now)),
    [listed, live, now],
  );
  return { ...query, devices };
}

export function useDevice(deviceId: string) {
  const source = useDataSource();
  const live = useLiveStore((state) => state.devices[deviceId] ?? NOT_LIVE);
  const now = useNow(5000);
  const query = useQuery({
    queryKey: ['device', deviceId],
    queryFn: ({ signal }) => source.device(deviceId, signal),
    refetchInterval: 60_000,
  });
  const listed = query.data;
  const device = useMemo(() => listed && mergeDevice(listed, live, now), [listed, live, now]);
  return { ...query, device };
}

export interface ChartWindow {
  spanMs: number;
  /** End of the window. Null follows the clock. */
  end: number | null;
}

/** The range is taken when the request starts, so a chart that follows the clock keeps one cache entry. */
function toRange({ spanMs, end }: ChartWindow): TimeRange {
  const to = end ?? Date.now();
  return { from: to - spanMs, to };
}

const CHART_REFETCH_MS = 30_000;

export function useReadings(deviceId: string, metric: Metric, window: ChartWindow) {
  const source = useDataSource();
  return useQuery({
    queryKey: ['readings', deviceId, metric, window],
    queryFn: ({ signal }) => source.readings(deviceId, metric, toRange(window), signal),
    refetchInterval: CHART_REFETCH_MS,
    // Keeps the old curve on screen while another range loads, but never the curve of another device.
    placeholderData: (previous) =>
      previous?.deviceId === deviceId && previous.metric === metric ? previous : undefined,
  });
}

export function useFleetPower(window: ChartWindow, siteId: string | undefined) {
  const source = useDataSource();
  return useQuery({
    queryKey: ['fleet-power', window, siteId],
    queryFn: ({ signal }) => source.fleetPower(toRange(window), siteId, signal),
    refetchInterval: CHART_REFETCH_MS,
    placeholderData: keepPreviousData,
  });
}

export function useAnomalies(filter: AnomalyQuery = {}) {
  const source = useDataSource();
  const live = useLiveStore((state) => state.anomalies);
  const { deviceId, kind, limit = 200 } = filter;
  const query = useQuery({
    queryKey: ['anomalies', deviceId, kind, limit],
    queryFn: ({ signal }) =>
      source.anomalies({ limit, ...(deviceId ? { deviceId } : {}), ...(kind ? { kind } : {}) }, signal),
    refetchInterval: 60_000,
  });
  const listed = query.data ?? NO_ANOMALIES;
  const anomalies = useMemo(
    () => mergeAnomalies(listed, live, { deviceId, kind }).slice(0, limit),
    [listed, live, deviceId, kind, limit],
  );
  return { ...query, anomalies };
}

/** The newest status: from the stream when it runs, from REST before the first event. */
export function usePipeline() {
  const source = useDataSource();
  const live = useLiveStore((state) => state.pipelineHistory.at(-1));
  const query = useQuery({
    queryKey: ['pipeline'],
    queryFn: ({ signal }) => source.pipeline(signal),
    refetchInterval: 30_000,
  });
  const listedIsNewer = live === undefined || query.dataUpdatedAt > live.at;
  return { ...query, status: listedIsNewer ? (query.data ?? live) : live };
}

export function shouldRetry(failures: number, error: Error): boolean {
  const { status = null } = error instanceof RequestError ? error : {};
  if (status !== null && status >= 400 && status < 500) return false;
  return failures < 2;
}

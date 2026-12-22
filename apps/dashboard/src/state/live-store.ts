import type { AnomalyEvent, DeviceDto, Metric, PipelineStatusDto, ReadingEvent } from '@etp/contracts';
import { create } from 'zustand';
import type { StreamStatus } from '../data/source';

export interface LiveDevice {
  lastSeen: string;
  latest: DeviceDto['latest'];
}

export interface PipelineSample extends PipelineStatusDto {
  at: number;
}

export interface LiveState {
  stream: StreamStatus;
  /** When the last event of any kind arrived. */
  lastEventAt: number | null;
  devices: Record<string, LiveDevice>;
  /** Anomalies that arrived while the page is open, newest first. */
  anomalies: AnomalyEvent[];
  pipelineHistory: PipelineSample[];
}

export interface LiveActions {
  setStream(stream: StreamStatus): void;
  addReadings(events: ReadingEvent[], at: number): void;
  addAnomaly(event: AnomalyEvent, at: number): void;
  addPipeline(status: PipelineStatusDto, at: number): void;
}

const MAX_ANOMALIES = 200;
const PIPELINE_HISTORY_MS = 15 * 60_000;

export const initialLiveState: LiveState = {
  stream: { state: 'connecting' },
  lastEventAt: null,
  devices: {},
  anomalies: [],
  pipelineHistory: [],
};

/** Late readings do arrive, so a value only replaces an older one. ISO UTC strings compare as text. */
export function mergeReading(current: LiveDevice | undefined, event: ReadingEvent): LiveDevice {
  const latest: DeviceDto['latest'] = { ...current?.latest };
  for (const [metric, value] of Object.entries(event.metrics) as [Metric, number][]) {
    const known = latest[metric];
    if (!known || known.ts < event.ts) latest[metric] = { value, ts: event.ts };
  }
  const lastSeen = current && current.lastSeen > event.ts ? current.lastSeen : event.ts;
  return { lastSeen, latest };
}

export function addAnomaly(list: AnomalyEvent[], event: AnomalyEvent): AnomalyEvent[] {
  if (list.some((known) => known.id === event.id)) return list;
  return [event, ...list].sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, MAX_ANOMALIES);
}

export const useLiveStore = create<LiveState & LiveActions>()((set) => ({
  ...initialLiveState,
  setStream: (stream) => set({ stream }),
  addReadings: (events, at) =>
    set((state) => {
      const devices = { ...state.devices };
      for (const event of events) devices[event.deviceId] = mergeReading(devices[event.deviceId], event);
      return { devices, lastEventAt: at };
    }),
  addAnomaly: (event, at) =>
    set((state) => ({ anomalies: addAnomaly(state.anomalies, event), lastEventAt: at })),
  addPipeline: (status, at) =>
    set((state) => ({
      pipelineHistory: [
        ...state.pipelineHistory.filter((sample) => sample.at > at - PIPELINE_HISTORY_MS),
        { ...status, at },
      ],
      lastEventAt: at,
    })),
}));

export const STALE_AFTER_MS = 15_000;

export type Connection = 'connecting' | 'live' | 'stale' | 'retrying';

export function connectionOf(state: Pick<LiveState, 'stream' | 'lastEventAt'>, now: number): Connection {
  if (state.stream.state === 'retrying') return 'retrying';
  if (state.lastEventAt === null) return 'connecting';
  if (now - state.lastEventAt > STALE_AFTER_MS) return 'stale';
  return state.stream.state === 'open' ? 'live' : 'connecting';
}

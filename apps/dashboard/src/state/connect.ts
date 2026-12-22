import type { ReadingEvent } from '@etp/contracts';
import type { DataSource } from '../data/source';
import { useLiveStore } from './live-store';

const FLUSH_MS = 500;

/**
 * Feeds the stream into the store. Readings are collected and written twice a second: a large fleet sends
 * far more often than anyone can read, and each write re-renders the charts.
 */
export function connectStream(source: DataSource, onReconnect: () => void): () => void {
  const store = useLiveStore.getState();
  let pending: ReadingEvent[] = [];
  let lost = false;

  const flush = setInterval(() => {
    if (pending.length === 0) return;
    const events = pending;
    pending = [];
    store.addReadings(events, Date.now());
  }, FLUSH_MS);

  const unsubscribe = source.subscribe({
    onReadings: (events) => {
      for (const event of events) pending.push(event);
    },
    onAnomaly: (event) => store.addAnomaly(event, Date.now()),
    onPipeline: (status) => store.addPipeline(status, Date.now()),
    onStatus: (status) => {
      store.setStream(status);
      if (status.state === 'retrying') lost = true;
      if (status.state !== 'open') return;
      // The stream does not replay what was missed; the REST queries do.
      if (lost) onReconnect();
      lost = false;
    },
  });

  return () => {
    clearInterval(flush);
    unsubscribe();
  };
}

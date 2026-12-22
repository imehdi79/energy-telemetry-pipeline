import type { StreamStatus } from './source';

export interface StreamOptions {
  onStatus(status: StreamStatus): void;
  events: Record<string, (data: unknown) => void>;
  createSource?: (url: string) => EventSource;
  random?: () => number;
}

/** 1 s, 2 s, 4 s ... up to 30 s, minus up to half at random so many browsers do not return together. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(30_000, 1000 * 2 ** (attempt - 1));
  return Math.round(ceiling * (1 - random() / 2));
}

/** A connection that delivers nothing for this long is treated as dead, even if the browser calls it open. */
export const SILENCE_LIMIT_MS = 45_000;

/**
 * EventSource reconnects by itself after a network error, but gives up for good when the server answers with
 * an error status (which is what a proxy does while the api restarts). So the retry is done here for both.
 */
export function openStream(url: string, options: StreamOptions): () => void {
  const { onStatus, events, createSource = (target) => new EventSource(target), random } = options;
  let source: EventSource | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;

  const watchSilence = () => {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(retry, SILENCE_LIMIT_MS);
  };

  function connect() {
    source = createSource(url);
    source.onopen = () => {
      onStatus({ state: 'open' });
      watchSilence();
    };
    source.onerror = retry;
    for (const [name, handle] of Object.entries(events)) {
      source.addEventListener(name, (event) => {
        attempt = 0;
        watchSilence();
        let data: unknown;
        try {
          data = JSON.parse((event as MessageEvent<string>).data);
        } catch {
          console.warn(`Ignored a "${name}" event that is not JSON.`);
          return;
        }
        handle(data);
      });
    }
  }

  function retry() {
    source?.close();
    clearTimeout(silenceTimer);
    clearTimeout(retryTimer);
    attempt += 1;
    const delay = backoffMs(attempt, random);
    onStatus({ state: 'retrying', attempt, retryAt: Date.now() + delay });
    retryTimer = setTimeout(connect, delay);
  }

  onStatus({ state: 'connecting' });
  connect();

  return () => {
    clearTimeout(retryTimer);
    clearTimeout(silenceTimer);
    source?.close();
  };
}

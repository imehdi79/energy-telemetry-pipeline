import type { AnomalyEvent, PipelineStatusDto, ReadingEvent, StreamEvents } from '@etp/contracts';
import { StreamClient } from './stream-client.js';

export const READINGS_INTERVAL_MS = 500;
export const PIPELINE_INTERVAL_MS = 2_000;
export const HEARTBEAT_INTERVAL_MS = 15_000;
/** Upper limit for one `readings` event. Beyond it the oldest readings are left out. */
export const MAX_READINGS_PER_EVENT = 2_000;

/** Comment lines are ignored by browsers, but keep proxies from closing a quiet connection. */
const HEARTBEAT = ': heartbeat\n\n';

export function eventFrame<Name extends keyof StreamEvents>(event: Name, data: StreamEvents[Name]): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Fans live events out to all connected clients. Every event is serialised once. */
export class StreamHub {
  private readonly clients = new Set<StreamClient>();
  private readings: ReadingEvent[] = [];
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly loadStatus: () => Promise<PipelineStatusDto>,
    private readonly onStatusError: (error: unknown) => void,
  ) {}

  get clientCount(): number {
    return this.clients.size;
  }

  start(): void {
    this.timers = [
      setInterval(() => this.flushReadings(), READINGS_INTERVAL_MS),
      setInterval(() => void this.sendStatus(), PIPELINE_INTERVAL_MS),
      setInterval(() => this.broadcast(HEARTBEAT), HEARTBEAT_INTERVAL_MS),
    ];
  }

  stop(): void {
    for (const timer of this.timers) clearInterval(timer);
    for (const client of this.clients) client.close();
    this.clients.clear();
  }

  /** Returns the function that removes the client again. */
  add(output: ConstructorParameters<typeof StreamClient>[0]): () => void {
    const client = new StreamClient(output);
    this.clients.add(client);
    // Sent at once: it opens the stream in the browser instead of leaving it pending.
    client.send(HEARTBEAT);
    return () => {
      this.clients.delete(client);
    };
  }

  pushReadings(events: readonly ReadingEvent[]): void {
    if (this.clients.size === 0) return;
    this.readings = [...this.readings, ...events].slice(-MAX_READINGS_PER_EVENT);
  }

  pushAnomaly(event: AnomalyEvent): void {
    this.broadcast(eventFrame('anomaly', event));
  }

  private flushReadings(): void {
    if (this.readings.length === 0) return;
    this.broadcast(eventFrame('readings', this.readings));
    this.readings = [];
  }

  private async sendStatus(): Promise<void> {
    if (this.clients.size === 0) return;
    try {
      this.broadcast(eventFrame('pipeline', await this.loadStatus()));
    } catch (error) {
      this.onStatusError(error);
    }
  }

  private broadcast(frame: string): void {
    for (const client of this.clients) client.send(frame);
  }
}

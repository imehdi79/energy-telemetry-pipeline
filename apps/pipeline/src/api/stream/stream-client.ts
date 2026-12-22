import type { Writable } from 'node:stream';

/** Frames kept for a client that reads too slowly: about ten seconds of the live view. */
export const MAX_QUEUED_FRAMES = 32;

/**
 * Writes frames to one connection. While the socket is full, frames wait in a short queue and the oldest
 * are dropped: a live view has no use for old data, and the server must not collect it for sleeping tabs.
 */
export class StreamClient {
  private readonly queue: string[] = [];
  private blocked = false;

  constructor(private readonly output: Pick<Writable, 'write' | 'end' | 'on'>) {
    output.on('drain', () => this.flush());
  }

  send(frame: string): void {
    if (this.queue.length === MAX_QUEUED_FRAMES) this.queue.shift();
    this.queue.push(frame);
    if (!this.blocked) this.flush();
  }

  close(): void {
    this.queue.length = 0;
    this.output.end();
  }

  private flush(): void {
    this.blocked = false;
    while (!this.blocked) {
      const frame = this.queue.shift();
      if (frame === undefined) return;
      this.blocked = !this.output.write(frame);
    }
  }
}

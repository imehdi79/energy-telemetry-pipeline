import type { PipelineStatusDto } from '@etp/contracts';

const RATE_WINDOW_MS = 60_000;
/** More batches than a minute has, also while the history is generated. */
const MAX_RECENT = 100;

/**
 * Stored values, duplicates and dead letters are counted for real. A browser has no Kafka and no database,
 * so lag and latency are invented: a smooth random walk with a short bump now and then.
 */
export class PipelineCounters {
  private stored = 0;
  private duplicates = 0;
  private deadLetters = 0;
  private lag = 12;
  private latencyMs = 140;
  private recent: { at: number; values: number }[] = [];

  constructor(private readonly random: () => number) {}

  addStored(values: number, at: number): void {
    this.stored += values;
    this.recent.push({ at, values });
    if (this.recent.length > MAX_RECENT) this.recent.shift();
  }

  addDuplicate(values: number): void {
    this.duplicates += values;
  }

  addDeadLetter(): void {
    this.deadLetters += 1;
  }

  step(): void {
    const bump = this.random() < 0.02 ? 6 : 1;
    this.lag = Math.max(0, this.lag * 0.8 + this.random() * 5 * bump);
    this.latencyMs = this.latencyMs * 0.85 + (90 + this.random() * 100 * bump) * 0.15;
  }

  status(now: number): PipelineStatusDto {
    this.recent = this.recent.filter((entry) => entry.at > now - RATE_WINDOW_MS);
    const values = this.recent.reduce((sum, entry) => sum + entry.values, 0);
    return {
      readingsStored: this.stored,
      duplicatesSkipped: this.duplicates,
      deadLetters: this.deadLetters,
      writerLag: Math.round(this.lag),
      ratePerSecond: values / (RATE_WINDOW_MS / 1000),
      endToEndP95Ms: this.latencyMs,
    };
  }
}

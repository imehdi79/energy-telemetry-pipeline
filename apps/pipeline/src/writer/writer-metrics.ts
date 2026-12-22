import { Counter, Gauge, Histogram } from 'prom-client';
import type { Registry } from 'prom-client';

export interface TopicPartitionLag {
  topic: string;
  partition: number;
  lag: number;
}

export function createWriterMetrics(registry: Registry, readLag: () => Promise<TopicPartitionLag[]>) {
  const registers = [registry];
  new Gauge({
    name: 'writer_consumer_lag',
    help: 'Messages in the partitions of this instance that are not committed yet',
    labelNames: ['topic', 'partition'] as const,
    registers,
    // Asks the broker on every scrape: the number has to keep growing while the database is away.
    async collect() {
      const lags = await readLag();
      this.reset();
      for (const { topic, partition, lag } of lags) this.set({ topic, partition }, lag);
    },
  });
  return {
    stored: new Counter({
      name: 'writer_readings_stored_total',
      help: 'Metric values stored',
      registers,
    }),
    duplicates: new Counter({
      name: 'writer_readings_duplicate_total',
      help: 'Metric values that were there already',
      registers,
    }),
    batchDuration: new Histogram({
      name: 'writer_batch_duration_seconds',
      help: 'Time to store one batch and commit its offsets, retries included',
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15, 60],
      registers,
    }),
    batchSize: new Histogram({
      name: 'writer_batch_size',
      help: 'Kafka messages per batch',
      buckets: [1, 5, 10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000],
      registers,
    }),
    endToEndLatency: new Histogram({
      name: 'writer_end_to_end_latency_seconds',
      help: 'Device timestamp to database commit, without readings that the device sent late',
      buckets: [0.05, 0.1, 0.25, 0.5, 0.75, 1, 2, 5, 10, 30, 60, 300],
      registers,
    }),
    retries: new Counter({
      name: 'writer_retries_total',
      help: 'Attempts that failed and were repeated',
      registers,
    }),
  };
}

export type WriterMetrics = ReturnType<typeof createWriterMetrics>;

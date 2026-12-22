import { afterEach, describe, expect, it } from 'vitest';
import { isOutage } from '../../src/api/outage.js';
import { KafkaMonitor, KafkaUnavailableError } from '../../src/kafka/kafka-monitor.js';
import { kafkaNames } from '../../src/kafka/names.js';

/** Uses the real client, but nothing listens on this port. */
const NOBODY = { KAFKA_BROKERS: ['127.0.0.1:1'] };

describe('KafkaMonitor without a broker', () => {
  let monitor: KafkaMonitor;
  const create = () => (monitor = new KafkaMonitor(NOBODY, kafkaNames(''), 'writer'));
  afterEach(() => monitor.disconnect());

  it('fails in time, in a way the api reports as an outage', async () => {
    const error = await create()
      .check()
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(KafkaUnavailableError);
    expect(isOutage(error)).toBe(true);
  }, 5_000);

  it('gives callers that ask the same at the same time one answer', async () => {
    create();
    const started = performance.now();
    await Promise.allSettled(Array.from({ length: 20 }, () => monitor.positions('topic')));
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('waits for the question on its way before it closes, and answers no more after that', async () => {
    const inFlight = expect(create().messageCount('topic')).rejects.toThrow(KafkaUnavailableError);
    await monitor.disconnect();
    await inFlight;
    await expect(monitor.check()).rejects.toThrow('closed');
  });
});

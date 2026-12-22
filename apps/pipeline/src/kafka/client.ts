import { KafkaJS } from '@confluentinc/kafka-javascript';
import type { KafkaConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';

/**
 * Waiting times grow after every failed attempt, by default up to 30 seconds in this package. A broker that
 * has restarted should be noticed within about a second.
 */
export const CONNECTION_BACKOFF = { initialMs: 100, maxMs: 1_000 };

const REPEAT_WARNING_AFTER_MS = 30_000;

/** While a broker is away the client reports it several times per second. One line now and then is enough. */
class KafkaLogger implements KafkaJS.Logger {
  private lastWarningAt = -Infinity;

  constructor(private readonly logger: Logger) {}

  error = (message: string): void => {
    const now = performance.now();
    const level = now - this.lastWarningAt >= REPEAT_WARNING_AFTER_MS ? 'warn' : 'debug';
    if (level === 'warn') this.lastWarningAt = now;
    this.logger[level]({ component: 'kafka-client' }, message);
  };
  warn = (message: string): void => this.logger.debug({ component: 'kafka-client' }, message);
  info = (message: string): void => this.logger.debug({ component: 'kafka-client' }, message);
  debug = (message: string): void => this.logger.trace({ component: 'kafka-client' }, message);
  namespace = (): KafkaJS.Logger => this;
  setLogLevel = (): void => undefined;
}

export function createKafka(config: Pick<KafkaConfig, 'KAFKA_BROKERS'>, clientId: string, logger: Logger) {
  return new KafkaJS.Kafka({
    kafkaJS: {
      clientId,
      brokers: config.KAFKA_BROKERS,
      logger: new KafkaLogger(logger),
      connectionTimeout: 5_000,
      retry: {
        // One attempt per connect(): the callers have their own loop, which a shutdown can end.
        retries: 0,
        // For reconnects and repeated requests, metadata lookups included.
        initialRetryTime: CONNECTION_BACKOFF.initialMs,
        maxRetryTime: CONNECTION_BACKOFF.maxMs,
      },
    },
  });
}

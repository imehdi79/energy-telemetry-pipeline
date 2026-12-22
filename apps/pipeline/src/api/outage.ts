import { KafkaUnavailableError } from '../kafka/kafka-monitor.js';

/** Connection failures of Node, and the PostgreSQL classes for lost connections, limits and shutdowns. */
const CONNECTION_CODES = /^(ECONN|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|08|53|57)/;
/** The database driver reports its own timeouts without a code. */
const TIMEOUT_MESSAGES = /timeout|connection terminated/i;

/** True if the request failed because the database or Kafka is away, not because of a mistake in here. */
export function isOutage(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error instanceof KafkaUnavailableError) return true;
  if ('code' in error && error.code !== undefined) return CONNECTION_CODES.test(String(error.code));
  return TIMEOUT_MESSAGES.test(error.message);
}

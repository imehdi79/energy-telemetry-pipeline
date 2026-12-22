import { anomalyEventSchema, deadLetterSchema, KAFKA_TOPICS, readingEventSchema } from '@etp/contracts';
import type { AnomalyEvent, DeadLetter, DlqReason, ReadingEvent } from '@etp/contracts';
import type { z } from 'zod';
import { validateMessage } from '../ingest/validate-message.js';
import type { OutgoingEvent } from '../kafka/event-publisher.js';
import { parseRecords } from '../kafka/parse-records.js';

export type ReplayOutcome =
  | { kind: 'accepted'; outgoing: OutgoingEvent }
  | { kind: 'still_invalid'; reason: DlqReason; detail: string }
  | { kind: 'filtered_out' }
  | { kind: 'unreadable'; detail: string };

/** Kafka records only have to match the schema of the topic they were refused on. */
const KAFKA_SOURCES: Partial<Record<string, (payload: Buffer, topic: string) => ReplayOutcome>> = {
  [KAFKA_TOPICS.readings]: recheck(readingEventSchema as z.ZodType<ReadingEvent>, (event) => ({
    topic: 'readings',
    event,
  })),
  [KAFKA_TOPICS.anomalies]: recheck(anomalyEventSchema as z.ZodType<AnomalyEvent>, (event) => ({
    topic: 'anomalies',
    event,
  })),
};

function recheck<T>(schema: z.ZodType<T>, toOutgoing: (event: T) => OutgoingEvent) {
  return (payload: Buffer, topic: string): ReplayOutcome => {
    const { accepted, rejected } = parseRecords(schema, topic, [payload], new Date());
    const [event] = accepted;
    const [refusal] = rejected;
    if (refusal) return { kind: 'still_invalid', reason: refusal.reason, detail: refusal.detail };
    return { kind: 'accepted', outgoing: toOutgoing(event as T) };
  };
}

/** Sends one record of the dead-letter topic through the current validation rules again. */
export function reprocess(
  value: Buffer | null,
  reason: DlqReason | undefined,
  topicPrefix: string,
): ReplayOutcome {
  const letter = readLetter(value);
  if (!letter) return { kind: 'unreadable', detail: 'not a dead letter' };
  if (reason && letter.reason !== reason) return { kind: 'filtered_out' };

  const payload = Buffer.from(letter.payloadBase64, 'base64');
  if (letter.source.system === 'kafka') {
    const { topic } = letter.source;
    const recheckRecord = KAFKA_SOURCES[topic.slice(topicPrefix.length)];
    return recheckRecord?.(payload, topic) ?? { kind: 'unreadable', detail: `unknown topic ${topic}` };
  }
  // Judged by the clock of its first arrival. Otherwise every letter would be too old after a week.
  const result = validateMessage(letter.source.topic, payload, new Date(letter.failedAt));
  return result.ok
    ? { kind: 'accepted', outgoing: { topic: 'readings', event: result.event } }
    : { kind: 'still_invalid', reason: result.reason, detail: result.deadLetter.detail };
}

function readLetter(value: Buffer | null): DeadLetter | undefined {
  try {
    return deadLetterSchema.safeParse(JSON.parse(value?.toString('utf8') ?? '')).data;
  } catch {
    return undefined;
  }
}

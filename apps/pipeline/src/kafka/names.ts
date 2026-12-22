import { KAFKA_TOPICS } from '@etp/contracts';

export type TopicRole = keyof typeof KAFKA_TOPICS;

/** Topic and consumer group names with the optional prefix applied. */
export interface KafkaNames {
  topics: Record<TopicRole, string>;
  group(name: string): string;
}

export const CONSUMER_GROUPS = { writer: 'writer', replay: 'dlq-replay', stream: 'api-stream' } as const;

export function kafkaNames(prefix: string): KafkaNames {
  return {
    topics: {
      readings: `${prefix}${KAFKA_TOPICS.readings}`,
      anomalies: `${prefix}${KAFKA_TOPICS.anomalies}`,
      deadLetter: `${prefix}${KAFKA_TOPICS.deadLetter}`,
    },
    group: (name) => `${prefix}${name}`,
  };
}

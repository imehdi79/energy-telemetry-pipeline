import { randomUUID } from 'node:crypto';

const env = process.env;

/** Defaults fit the Compose stack as seen from the host. */
export const settings = {
  mqttUrl: env.MQTT_URL || 'mqtt://localhost:1883',
  mqttUsername: env.MQTT_USERNAME || undefined,
  mqttPassword: env.MQTT_PASSWORD || undefined,
  kafkaBrokers: env.KAFKA_BROKERS || 'localhost:9094',
  /** Same meaning as in the services. */
  kafkaTopicPrefix: env.KAFKA_TOPIC_PREFIX || '',
  databaseUrl: env.DATABASE_URL || 'postgres://telemetry:telemetry@localhost:5432/telemetry',
  apiUrl: env.API_URL || 'http://localhost:4000',
};

export function numberFromEnv(name: string, fallback: number): number {
  const text = env[name];
  if (!text) return fallback;
  const value = Number(text);
  if (!(value > 0)) throw new Error(`${name} has to be a positive number, got "${text}"`);
  return value;
}

/** Marks everything one run sends, so that other traffic in the same system does not disturb it. */
export const newRunId = () => randomUUID().slice(0, 8);

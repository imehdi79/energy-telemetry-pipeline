import { z } from 'zod';

/** An empty value counts as unset: compose files and Helm charts pass `VAR=` for optional settings. */
const optionalText = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const positiveInt = (fallback: number, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(1).max(max).default(fallback);

const urlWithProtocol = (protocols: readonly string[], fallback: string) =>
  z
    .string()
    .refine((value) => URL.canParse(value) && protocols.includes(new URL(value).protocol), {
      message: `must be a URL starting with ${protocols.map((protocol) => `${protocol}//`).join(' or ')}`,
    })
    .default(fallback);

const logging = {
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
};

const kafka = {
  KAFKA_BROKERS: z
    .string()
    .default('localhost:9092')
    .transform((value) => value.split(',').map((broker) => broker.trim()))
    .pipe(z.array(z.string().regex(/^[^\s:]+:\d+$/, 'must be host:port, separated by commas')).min(1)),
  /** Put in front of topic and consumer group names, so that several environments can share one cluster. */
  KAFKA_TOPIC_PREFIX: z
    .string()
    .regex(/^[A-Za-z0-9._-]*$/)
    .max(100)
    .default(''),
};

const database = {
  DATABASE_URL: urlWithProtocol(
    ['postgres:', 'postgresql:'],
    'postgres://telemetry:telemetry@localhost:5432/telemetry',
  ),
};

const http = (port: number) => ({ HTTP_PORT: z.coerce.number().int().min(0).max(65_535).default(port) });

export const ingestConfigSchema = z.object({
  ...logging,
  ...kafka,
  ...http(4001),
  MQTT_URL: urlWithProtocol(['mqtt:', 'mqtts:', 'tcp:', 'ssl:', 'ws:', 'wss:'], 'mqtt://localhost:1883'),
  MQTT_USERNAME: optionalText,
  MQTT_PASSWORD: optionalText,
  MQTT_CLIENT_ID: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,100}$/)
    .default('ingest-0'),
  MQTT_CONNECTIONS: positiveInt(64, 256),
});
export type IngestConfig = z.infer<typeof ingestConfigSchema>;

export const writerConfigSchema = z.object({
  ...logging,
  ...kafka,
  ...database,
  ...http(4002),
  WRITER_BATCH_SIZE: positiveInt(1000, 10_000),
});
export type WriterConfig = z.infer<typeof writerConfigSchema>;

export const apiConfigSchema = z.object({
  ...logging,
  ...kafka,
  ...database,
  ...http(4000),
  CORS_ORIGIN: optionalText,
});
export type ApiConfig = z.infer<typeof apiConfigSchema>;

export const migrateConfigSchema = z.object({
  ...logging,
  ...kafka,
  ...database,
  KAFKA_REPLICATION_FACTOR: positiveInt(1, 10),
});
export type MigrateConfig = z.infer<typeof migrateConfigSchema>;

export const replayConfigSchema = z.object({ ...logging, ...kafka, ...database });
export type ReplayConfig = z.infer<typeof replayConfigSchema>;

export type KafkaConfig = Pick<ReplayConfig, 'KAFKA_BROKERS' | 'KAFKA_TOPIC_PREFIX'>;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export function loadConfig<T>(schema: z.ZodType<T>, env: NodeJS.ProcessEnv): T {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  // Only names and rules, never the values: DATABASE_URL and MQTT_PASSWORD are secrets.
  const problems = result.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
  throw new ConfigError(`Invalid settings:\n${problems.join('\n')}`);
}

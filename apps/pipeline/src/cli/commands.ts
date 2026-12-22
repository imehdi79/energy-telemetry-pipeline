import { ApiModule } from '../api/api.module.js';
import { configureApi } from '../api/configure-api.js';
import {
  apiConfigSchema,
  ingestConfigSchema,
  loadConfig,
  migrateConfigSchema,
  replayConfigSchema,
  writerConfigSchema,
} from '../common/config.js';
import { createLogger } from '../common/logger.js';
import { IngestModule } from '../ingest/ingest.module.js';
import { migrate } from '../migrate/migrate.js';
import { parseReplayOptions } from '../replay/replay-options.js';
import { replayDeadLetters } from '../replay/replay.js';
import { WriterModule } from '../writer/writer.module.js';
import { serve } from './serve.js';

export interface Command {
  summary: string;
  run(args: readonly string[], env: NodeJS.ProcessEnv): Promise<void>;
}

export const COMMANDS: Readonly<Record<string, Command>> = {
  ingest: {
    summary: 'MQTT to Kafka',
    run: (_args, env) => {
      const config = loadConfig(ingestConfigSchema, env);
      const logger = createLogger('ingest', config.LOG_LEVEL);
      return serve({ module: IngestModule.forRoot(config, logger), port: config.HTTP_PORT, logger });
    },
  },
  writer: {
    summary: 'Kafka to TimescaleDB',
    run: (_args, env) => {
      const config = loadConfig(writerConfigSchema, env);
      const logger = createLogger('writer', config.LOG_LEVEL);
      return serve({ module: WriterModule.forRoot(config, logger), port: config.HTTP_PORT, logger });
    },
  },
  api: {
    summary: 'REST, live stream and OpenAPI',
    run: (_args, env) => {
      const config = loadConfig(apiConfigSchema, env);
      const logger = createLogger('api', config.LOG_LEVEL);
      return serve({
        module: ApiModule.forRoot(config, logger),
        port: config.HTTP_PORT,
        logger,
        configure: (app) => configureApi(app, config, logger),
      });
    },
  },
  migrate: {
    summary: 'Create or update topics and tables, then exit',
    run: (_args, env) => {
      const config = loadConfig(migrateConfigSchema, env);
      return migrate(config, createLogger('migrate', config.LOG_LEVEL));
    },
  },
  'replay-dlq': {
    summary: 'Send dead letters through validation again (--dry-run, --reason=, --from-beginning)',
    run: async (args, env) => {
      const options = parseReplayOptions(args);
      const config = loadConfig(replayConfigSchema, env);
      const logger = createLogger('replay-dlq', config.LOG_LEVEL);
      const report = await replayDeadLetters(config, options, logger);
      logger.info({ ...report, dryRun: options.dryRun }, 'replay finished');
    },
  },
};

export function usage(): string {
  const lines = Object.entries(COMMANDS).map(([name, { summary }]) => `  ${name.padEnd(12)}${summary}`);
  return `Usage: node dist/main.js <command>\n\n${lines.join('\n')}`;
}

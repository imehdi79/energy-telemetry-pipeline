import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import type { WriterConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';
import { Database } from '../database/database.js';
import { RuntimeModule } from '../operations/runtime.module.js';
import { WriterService } from './writer.service.js';

/** One for the batch, one for the health check, one to spare. */
const MAX_CONNECTIONS = 3;

@Module({})
export class WriterModule {
  static forRoot(config: WriterConfig, logger: Logger): DynamicModule {
    return {
      module: WriterModule,
      imports: [RuntimeModule.forRole('writer', config, logger)],
      providers: [
        {
          provide: Database,
          useValue: new Database(config.DATABASE_URL, 'etp-writer', MAX_CONNECTIONS, logger),
        },
        WriterService,
      ],
    };
  }
}

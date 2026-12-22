import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import type { IngestConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';
import { RuntimeModule } from '../operations/runtime.module.js';
import { IngestService } from './ingest.service.js';

@Module({})
export class IngestModule {
  static forRoot(config: IngestConfig, logger: Logger): DynamicModule {
    return {
      module: IngestModule,
      imports: [RuntimeModule.forRole('ingest', config, logger)],
      providers: [IngestService],
    };
  }
}

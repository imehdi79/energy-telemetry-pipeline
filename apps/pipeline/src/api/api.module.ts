import { Inject, Module } from '@nestjs/common';
import type { DynamicModule, MiddlewareConsumer, NestModule, OnApplicationShutdown } from '@nestjs/common';
import { Registry } from 'prom-client';
import type { ApiConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';
import { Database } from '../database/database.js';
import { KafkaMonitor } from '../kafka/kafka-monitor.js';
import { HealthRegistry } from '../operations/health-registry.js';
import { RuntimeModule } from '../operations/runtime.module.js';
import { httpMetrics } from './http-metrics.js';
import { PipelineStatusService } from './pipeline-status.service.js';
import { LiveFeedService } from './stream/live-feed.service.js';
import { StreamController } from './stream/stream.controller.js';
import { TelemetryController } from './telemetry.controller.js';
import { TelemetryRepository } from './telemetry.repository.js';

const MAX_CONNECTIONS = 10;

@Module({})
export class ApiModule implements NestModule, OnApplicationShutdown {
  constructor(
    @Inject(Registry) private readonly registry: Registry,
    @Inject(Database) private readonly database: Database,
    @Inject(KafkaMonitor) private readonly monitor: KafkaMonitor,
    @Inject(HealthRegistry) health: HealthRegistry,
  ) {
    health.add('database', () => database.ping());
    // Only the live stream and /api/pipeline need Kafka. Failing here would take the whole API away with it.
    health.add('kafka', () => monitor.check(), { required: false });
  }

  static forRoot(config: ApiConfig, logger: Logger): DynamicModule {
    return {
      module: ApiModule,
      imports: [RuntimeModule.forRole('api', config, logger)],
      controllers: [TelemetryController, StreamController],
      providers: [
        {
          provide: Database,
          useValue: new Database(config.DATABASE_URL, 'etp-api', MAX_CONNECTIONS, logger),
        },
        TelemetryRepository,
        PipelineStatusService,
        LiveFeedService,
      ],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(httpMetrics(this.registry)).forRoutes('{*path}');
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.database.close(), this.monitor.disconnect()]);
  }
}

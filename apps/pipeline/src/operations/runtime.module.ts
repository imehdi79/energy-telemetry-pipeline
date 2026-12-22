import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { collectDefaultMetrics, Registry } from 'prom-client';
import type { KafkaConfig } from '../common/config.js';
import type { Logger } from '../common/logger.js';
import { createKafka } from '../kafka/client.js';
import { EventPublisher } from '../kafka/event-publisher.js';
import { KafkaMonitor } from '../kafka/kafka-monitor.js';
import { CONSUMER_GROUPS, kafkaNames } from '../kafka/names.js';
import { HealthRegistry } from './health-registry.js';
import { OperationsController } from './operations.controller.js';
import { CONFIG, KAFKA, KAFKA_NAMES, LOGGER } from './tokens.js';

/** What every long-running role shares: settings, log, Kafka, health and metrics endpoints. */
@Module({})
export class RuntimeModule {
  static forRole(role: string, config: KafkaConfig, logger: Logger): DynamicModule {
    const kafka = createKafka(config, role, logger);
    const names = kafkaNames(config.KAFKA_TOPIC_PREFIX);
    const registry = new Registry();
    collectDefaultMetrics({ register: registry });

    const providers = [
      { provide: CONFIG, useValue: config },
      { provide: LOGGER, useValue: logger },
      { provide: KAFKA, useValue: kafka },
      { provide: KAFKA_NAMES, useValue: names },
      { provide: Registry, useValue: registry },
      { provide: HealthRegistry, useValue: new HealthRegistry(logger) },
      { provide: EventPublisher, useValue: new EventPublisher(kafka, names, logger) },
      {
        provide: KafkaMonitor,
        useValue: new KafkaMonitor(config, names, names.group(CONSUMER_GROUPS.writer)),
      },
    ];
    return {
      module: RuntimeModule,
      global: true,
      controllers: [OperationsController],
      providers,
      exports: providers.map(({ provide }) => provide),
    };
  }
}

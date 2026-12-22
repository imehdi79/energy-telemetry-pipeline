import { Inject, Injectable } from '@nestjs/common';
import type { PipelineStatusDto } from '@etp/contracts';
import { SingleFlightCache } from '../common/single-flight-cache.js';
import { KafkaMonitor } from '../kafka/kafka-monitor.js';
import { lagOf } from '../kafka/lag.js';
import { CONSUMER_GROUPS } from '../kafka/names.js';
import type { KafkaNames } from '../kafka/names.js';
import { KAFKA_NAMES } from '../operations/tokens.js';
import { TelemetryRepository } from './telemetry.repository.js';

const CACHE_MS = 2_000;

@Injectable()
export class PipelineStatusService {
  private readonly cache = new SingleFlightCache(CACHE_MS, () => this.load());

  constructor(
    @Inject(TelemetryRepository) private readonly repository: TelemetryRepository,
    @Inject(KafkaMonitor) private readonly monitor: KafkaMonitor,
    @Inject(KAFKA_NAMES) private readonly names: KafkaNames,
  ) {}

  /** Cached, because every open dashboard asks for the same numbers. */
  status(): Promise<PipelineStatusDto> {
    return this.cache.get();
  }

  private async load(): Promise<PipelineStatusDto> {
    const { topics } = this.names;
    const [writer, positions, deadLetters] = await Promise.all([
      this.repository.writerStatus(),
      this.monitor.positions(this.names.group(CONSUMER_GROUPS.writer), topics.readings),
      this.monitor.messageCount(topics.deadLetter),
    ]);
    return {
      readingsStored: writer.stored,
      duplicatesSkipped: writer.duplicates,
      deadLetters,
      writerLag: positions.reduce((sum, position) => sum + lagOf(position), 0),
      ratePerSecond: Math.round(writer.ratePerSecond * 10) / 10,
      endToEndP95Ms: writer.endToEndP95Ms === null ? null : Math.round(writer.endToEndP95Ms),
    };
  }
}

import type { KafkaJS } from '@confluentinc/kafka-javascript';
import { partitionPositions } from './lag.js';
import type { PartitionPosition } from './lag.js';
import type { KafkaNames } from './names.js';

const TIMEOUT_MS = 3_000;

/** Read-only questions to the cluster: is it there, how much is in a topic, how far is a group. */
export class KafkaMonitor {
  private admin: Promise<KafkaJS.Admin> | undefined;

  constructor(
    private readonly kafka: KafkaJS.Kafka,
    private readonly names: KafkaNames,
  ) {}

  /** Fails if the cluster does not answer, or if `migrate` has not created the topics yet. */
  async check(): Promise<void> {
    const existing = new Set(await this.ask((admin) => admin.listTopics({ timeout: TIMEOUT_MS })));
    const missing = Object.values(this.names.topics).filter((topic) => !existing.has(topic));
    if (missing.length > 0) throw new Error(`topics missing, run migrate: ${missing.join(', ')}`);
  }

  positions(groupId: string, topic: string): Promise<PartitionPosition[]> {
    return this.ask(async (admin) => {
      const [watermarks, committed] = await Promise.all([
        admin.fetchTopicOffsets(topic),
        admin.fetchOffsets({ groupId, topics: [topic], timeout: TIMEOUT_MS }),
      ]);
      return partitionPositions(
        watermarks,
        committed.find((entry) => entry.topic === topic)?.partitions ?? [],
      );
    });
  }

  /** The same without a group: every partition stands at its oldest message. */
  watermarks(topic: string): Promise<PartitionPosition[]> {
    return this.ask(async (admin) => partitionPositions(await admin.fetchTopicOffsets(topic), []));
  }

  /** Messages ever written to a topic, including those that retention has removed since. */
  async messageCount(topic: string): Promise<number> {
    return (await this.watermarks(topic)).reduce((sum, { end }) => sum + end, 0);
  }

  async disconnect(): Promise<void> {
    const admin = this.admin;
    this.admin = undefined;
    await (await admin?.catch(() => undefined))?.disconnect();
  }

  /**
   * After a broker restart an admin client can go on timing out for good, while a new one works. So a
   * client that has failed is not used again.
   */
  private async ask<T>(question: (admin: KafkaJS.Admin) => Promise<T>): Promise<T> {
    this.admin ??= this.open();
    const current = this.admin;
    try {
      return await question(await current);
    } catch (error) {
      if (this.admin === current) {
        this.admin = undefined;
        void current.then((admin) => admin.disconnect()).catch(() => undefined);
      }
      throw error;
    }
  }

  private async open(): Promise<KafkaJS.Admin> {
    const admin = this.kafka.admin();
    await admin.connect();
    return admin;
  }
}

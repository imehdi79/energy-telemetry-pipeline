import { randomUUID } from 'node:crypto';
import { deadLetterSchema } from '@etp/contracts';
import type { DeadLetter } from '@etp/contracts';
import type { Environment } from './environment.js';

/** Writes raw values, valid or not. */
export async function produceRaw(environment: Environment, topic: string, values: string[]): Promise<void> {
  const producer = environment.kafka.producer();
  await producer.connect();
  await producer.send({ topic, messages: values.map((value) => ({ key: 'raw', value })) });
  await producer.disconnect();
}

/** Makes a group that has no members read a topic from its beginning again. */
export async function rewindGroup(environment: Environment, groupId: string, topic: string): Promise<void> {
  const partitions = await environment.monitor.watermarks(topic);
  const consumer = environment.kafka.consumer({ kafkaJS: { groupId, autoCommit: false } });
  // Connected but not subscribed: it can commit for the group without joining it.
  await consumer.connect();
  await consumer.commitOffsets(partitions.map(({ partition }) => ({ topic, partition, offset: '0' })));
  await consumer.disconnect();
}

/** Reads a topic from its beginning until `count` messages have arrived. */
export async function readTopic(environment: Environment, topic: string, count: number): Promise<unknown[]> {
  const consumer = environment.kafka.consumer({
    kafkaJS: { groupId: `test-${randomUUID()}`, fromBeginning: true, autoCommit: false },
  });
  const values: unknown[] = [];
  await consumer.connect();
  await consumer.subscribe({ topics: [topic] });
  const complete = new Promise<void>((resolve) => {
    void consumer.run({
      eachMessage: ({ message }) => {
        values.push(JSON.parse(message.value!.toString()));
        if (values.length >= count) resolve();
        return Promise.resolve();
      },
    });
  });
  await complete;
  await consumer.disconnect();
  return values;
}

export async function readDeadLetters(environment: Environment, count: number): Promise<DeadLetter[]> {
  const values = await readTopic(environment, environment.names.topics.deadLetter, count);
  return values.map((value) => deadLetterSchema.parse(value));
}

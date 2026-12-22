/** Kafka topics. The version is part of the name: a breaking change gets a new topic, not a new shape. */
export const KAFKA_TOPICS = {
  readings: 'telemetry.readings.v1',
  anomalies: 'telemetry.anomalies.v1',
  deadLetter: 'telemetry.dlq.v1',
} as const;

export type KafkaTopic = (typeof KAFKA_TOPICS)[keyof typeof KAFKA_TOPICS];

export const MQTT_ROOT = 'telemetry/v1';

/** `readings`: JSON straight from a device. `enocean`: a radio telegram forwarded by a gateway. */
export type MqttChannel = 'readings' | 'enocean';

const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

export function mqttTopic(siteId: string, senderId: string, channel: MqttChannel): string {
  return `${MQTT_ROOT}/${siteId}/${senderId}/${channel}`;
}

export function parseMqttTopic(
  topic: string,
): { siteId: string; senderId: string; channel: MqttChannel } | undefined {
  const [root, version, siteId, senderId, channel, ...rest] = topic.split('/');
  if (`${root}/${version}` !== MQTT_ROOT || rest.length > 0) return undefined;
  if (!siteId || !senderId || !SEGMENT.test(siteId) || !SEGMENT.test(senderId)) return undefined;
  if (channel !== 'readings' && channel !== 'enocean') return undefined;
  return { siteId, senderId, channel };
}

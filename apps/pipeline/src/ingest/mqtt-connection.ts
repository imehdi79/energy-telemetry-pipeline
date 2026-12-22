import { MQTT_ROOT } from '@etp/contracts';
import mqtt from 'mqtt';
import type { IPublishPacket, MqttClient } from 'mqtt';
import type { IngestConfig } from '../common/config.js';
import { errorMessage } from '../common/errors.js';
import type { Logger } from '../common/logger.js';

/** How long the broker keeps messages for an instance that is gone. */
const SESSION_EXPIRY_SECONDS = 24 * 60 * 60;
/** Messages the broker may send ahead of the acknowledgements. */
const RECEIVE_MAXIMUM = 50;
/**
 * The broker discards bigger packets instead of sending them. A dead letter wraps its payload in base64 and
 * has to fit into a Kafka message (1 MB); one that never fits would block the connection for good.
 */
const MAXIMUM_PACKET_SIZE = 256 * 1024;

export const SUBSCRIPTIONS = [
  `$share/ingest/${MQTT_ROOT}/+/+/readings`,
  `$share/ingest/${MQTT_ROOT}/+/+/enocean`,
];

/** Resolves once the message is safe. `signal` fires when the answer is no longer of use. */
export type MessageHandler = (topic: string, payload: Buffer, signal: AbortSignal) => Promise<void>;

type MqttSettings = Pick<IngestConfig, 'MQTT_URL' | 'MQTT_USERNAME' | 'MQTT_PASSWORD'>;

/** One persistent MQTT session that acknowledges a message only after its handler has resolved. */
export class MqttConnection {
  private readonly client: MqttClient;
  private readonly inFlight = new Set<Promise<void>>();
  /** Replaced with every connection: an acknowledgement is only valid on the one that delivered the packet. */
  private link = new AbortController();
  private subscribed = false;
  private stopping = false;

  constructor(
    settings: MqttSettings,
    readonly clientId: string,
    private readonly handler: MessageHandler,
    private readonly logger: Logger,
  ) {
    this.client = mqtt.connect(settings.MQTT_URL, {
      protocolVersion: 5,
      clientId,
      username: settings.MQTT_USERNAME,
      password: settings.MQTT_PASSWORD,
      clean: false,
      resubscribe: false,
      keepalive: 30,
      reconnectPeriod: 2_000,
      connectTimeout: 10_000,
      properties: {
        sessionExpiryInterval: SESSION_EXPIRY_SECONDS,
        receiveMaximum: RECEIVE_MAXIMUM,
        maximumPacketSize: MAXIMUM_PACKET_SIZE,
      },
    });
    // MQTT.js sends the PUBACK when this callback is called without an error, and not at all otherwise.
    this.client.handleMessage = (packet, callback) => {
      if (this.stopping) return;
      const work = this.handle(packet, this.link.signal, callback).finally(() => this.inFlight.delete(work));
      this.inFlight.add(work);
    };
    this.client.on('connect', () => void this.subscribe());
    this.client.on('close', () => this.dropLink());
    this.client.on('error', (error) => logger.warn({ clientId, error }, 'MQTT connection error'));
  }

  get isReady(): boolean {
    return this.client.connected && this.subscribed;
  }

  /**
   * Takes no further messages, waits for those in flight and their acknowledgements, then disconnects.
   * What is not done after `timeoutMs` stays unacknowledged, and the broker delivers it again.
   */
  async stop(timeoutMs: number): Promise<void> {
    this.stopping = true;
    const deadline = setTimeout(() => this.link.abort(), timeoutMs);
    await Promise.allSettled(this.inFlight);
    clearTimeout(deadline);
    // The session stays on the broker, which keeps what arrives until this client id is back.
    await this.client.endAsync();
  }

  private async handle(
    packet: IPublishPacket,
    signal: AbortSignal,
    callback: (error?: Error) => void,
  ): Promise<void> {
    try {
      await this.handler(packet.topic, toBuffer(packet.payload), signal);
      // Packet ids are reused. On a newer connection this one may already stand for another message.
      if (signal.aborted) throw new Error('connection was lost before the acknowledgement');
      callback();
    } catch (error) {
      this.logger.debug({ clientId: this.clientId, error }, 'message not acknowledged');
      callback(error instanceof Error ? error : new Error(errorMessage(error)));
    }
  }

  private async subscribe(): Promise<void> {
    try {
      const grants = await this.client.subscribeAsync(SUBSCRIPTIONS, { qos: 1 });
      const refused = grants.find((grant) => grant.qos >= 128);
      if (refused) throw new Error(`broker refused ${refused.topic}`);
      this.subscribed = true;
    } catch (error) {
      if (this.stopping || !this.client.connected) return;
      this.logger.error({ clientId: this.clientId, error }, 'MQTT subscription failed, reconnecting');
      this.client.stream.destroy();
    }
  }

  private dropLink(): void {
    this.subscribed = false;
    this.link.abort();
    this.link = new AbortController();
  }
}

function toBuffer(payload: string | Buffer): Buffer {
  return typeof payload === 'string' ? Buffer.from(payload) : payload;
}

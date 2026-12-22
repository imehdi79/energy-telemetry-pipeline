import { DLQ_REASONS, mqttTopic } from '@etp/contracts';
import type { DlqReason, ReadingEvent } from '@etp/contracts';
import { encodeTelegram } from '@etp/devices';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ingestConfigSchema, loadConfig } from '../../src/common/config.js';
import type { IngestConfig } from '../../src/common/config.js';
import { IngestModule } from '../../src/ingest/ingest.module.js';
import { createEnvironment, describeIntegration, logger, startRole } from './support/environment.js';
import type { Environment, RunningRole } from './support/environment.js';
import { readDeadLetters, readTopic } from './support/kafka.js';

const CONNECTIONS = 3;

describeIntegration('ingest', () => {
  let environment: Environment;
  let config: IngestConfig;
  let ingest: RunningRole;
  let device: MqttClient;
  let site: string;

  beforeAll(async () => {
    environment = await createEnvironment();
    site = `site-${environment.id}`;
    config = loadConfig(ingestConfigSchema, {
      ...environment.env,
      MQTT_CLIENT_ID: `test-${environment.id}`,
      MQTT_CONNECTIONS: String(CONNECTIONS),
    });
    await start();
    device = await mqtt.connectAsync(config.MQTT_URL, { protocolVersion: 5 });
  });

  afterAll(async () => {
    await device.endAsync();
    await ingest.stop();
    // A session left behind would go on taking its share of the messages.
    for (let index = 0; index < CONNECTIONS; index += 1) {
      const clientId = `${config.MQTT_CLIENT_ID}-${index}`;
      const session = await mqtt.connectAsync(config.MQTT_URL, { protocolVersion: 5, clientId, clean: true });
      await session.endAsync();
    }
    await environment.cleanUp();
  });

  async function start(): Promise<void> {
    ingest = await startRole(IngestModule.forRoot(config, logger));
    await vi.waitFor(async () => expect((await fetch(`${ingest.url}/health/ready`)).status).toBe(200), {
      timeout: 20_000,
      interval: 100,
    });
  }

  const message = (deviceId: string, overrides: object = {}) =>
    JSON.stringify({
      v: 1,
      deviceId,
      type: 'smart_meter',
      seq: 1,
      ts: new Date().toISOString(),
      metrics: { voltage_v: 230 },
      ...overrides,
    });

  const publish = (sender: string, channel: 'readings' | 'enocean', payload: string) =>
    device.publishAsync(mqttTopic(site, sender, channel), payload, { qos: 1 });

  it('publishes JSON messages and EnOcean telegrams as reading events', async () => {
    const receivedAt = new Date().toISOString();
    const telegram = encodeTelegram({ eep: 'D5-00-01', senderId: '0181a3f2', metrics: { contact_open: 1 } });
    await publish('meter-1', 'readings', message('meter-1'));
    await publish(
      'gw-1',
      'enocean',
      JSON.stringify({ v: 1, gatewayId: 'gw-1', eep: 'D5-00-01', receivedAt, telegram }),
    );
    const events = (await readTopic(environment, environment.names.topics.readings, 2)) as ReadingEvent[];
    const byDevice = new Map(events.map((event) => [event.deviceId, event]));
    expect(byDevice.get('meter-1')).toMatchObject({ siteId: site, metrics: { voltage_v: 230 } });
    expect(byDevice.get('eo-0181a3f2')).toMatchObject({
      ts: receivedAt,
      seq: null,
      metrics: { contact_open: 1 },
    });
  });

  it('sends refused messages to the dead-letter topic, one for every reason', async () => {
    const gateway = (telegram: string) =>
      JSON.stringify({
        v: 1,
        gatewayId: 'gw-1',
        eep: 'D5-00-01',
        receivedAt: new Date().toISOString(),
        telegram,
      });
    const cases: Record<DlqReason, [topic: string, payload: string]> = {
      invalid_topic: [`telemetry/v1/${site}/not valid/readings`, message('meter-1')],
      invalid_json: [mqttTopic(site, 'meter-1', 'readings'), '{"v":1'],
      schema_violation: [
        mqttTopic(site, 'meter-1', 'readings'),
        message('meter-1', { metrics: { voltage_v: -1 } }),
      ],
      device_mismatch: [mqttTopic(site, 'meter-1', 'readings'), message('meter-2')],
      invalid_telegram: [mqttTopic(site, 'gw-1', 'enocean'), gateway('55000707')],
      timestamp_out_of_range: [
        mqttTopic(site, 'meter-1', 'readings'),
        message('meter-1', { ts: '2020-01-01T00:00:00Z' }),
      ],
    };
    for (const [topic, payload] of Object.values(cases)) {
      await device.publishAsync(topic, payload, { qos: 1 });
    }

    const letters = await readDeadLetters(environment, DLQ_REASONS.length);
    for (const [reason, [topic, payload]] of Object.entries(cases)) {
      const letter = letters.find((candidate) => candidate.reason === reason);
      expect(letter?.source, reason).toEqual({ system: 'mqtt', topic });
      expect(Buffer.from(letter!.payloadBase64, 'base64').toString()).toBe(payload);
    }
    const metrics = await (await fetch(`${ingest.url}/metrics`)).text();
    for (const reason of DLQ_REASONS) {
      expect(metrics).toContain(`ingest_dead_letters_total{reason="${reason}"} 1`);
    }
    expect(metrics).toContain(`ingest_mqtt_connected ${CONNECTIONS}`);
  });

  it('receives after a restart what was published while it was away', async () => {
    await ingest.stop();
    await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        publish(`away-${index}`, 'readings', message(`away-${index}`)),
      ),
    );
    await start();
    const events = (await readTopic(environment, environment.names.topics.readings, 22)) as ReadingEvent[];
    const away = new Set(events.map(({ deviceId }) => deviceId).filter((id) => id.startsWith('away-')));
    expect(away.size).toBe(20);
  });
});

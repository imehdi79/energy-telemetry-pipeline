import { randomUUID } from 'node:crypto';
import type {
  AnomalyEvent,
  DeviceDto,
  FleetPowerDto,
  PipelineStatusDto,
  ReadingEvent,
  SeriesDto,
} from '@etp/contracts';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ApiModule } from '../../src/api/api.module.js';
import { configureApi } from '../../src/api/configure-api.js';
import type { OutgoingEvent } from '../../src/kafka/event-publisher.js';
import { WriterModule } from '../../src/writer/writer.module.js';
import { createEnvironment, describeIntegration, logger, startRole } from './support/environment.js';
import type { Environment, RunningRole } from './support/environment.js';
import { meterReading, spike } from './support/events.js';

const MINUTE = 60_000;

describeIntegration('api', () => {
  let environment: Environment;
  let api: RunningRole;
  let writer: RunningRole;
  /** The start of a minute that has already ended. */
  const start = new Date(Math.floor(Date.now() / MINUTE) * MINUTE - 5 * MINUTE);
  const at = (seconds: number) => new Date(start.getTime() + seconds * 1_000);
  const anomalies = [spike(randomUUID(), 'meter-1', at(1)), spike(randomUUID(), 'meter-1', at(2))];

  const get = async <T>(path: string) => {
    const response = await fetch(`${api.url}${path}`);
    return {
      status: response.status,
      type: response.headers.get('content-type'),
      body: (await response.json()) as T,
    };
  };

  beforeAll(async () => {
    environment = await createEnvironment();
    writer = await startRole(WriterModule.forRoot(environment.writerConfig, logger));
    api = await startRole(ApiModule.forRoot(environment.apiConfig, logger), (app) =>
      configureApi(app, environment.apiConfig, logger),
    );
    const solar: ReadingEvent = {
      ...meterReading('pv-1', at(10), { pv_power_w: 3_000 }),
      type: 'solar_inverter',
    };
    const readings = [
      meterReading('meter-1', at(0), { active_power_w: 100 }),
      meterReading('meter-1', at(30), { active_power_w: 300 }),
      meterReading('meter-2', at(5), { active_power_w: 50 }),
      { ...meterReading('meter-3', at(5), { active_power_w: 1_000 }), siteId: 'other-site' },
      solar,
    ];
    await environment.publisher.publish([
      ...readings.map((event): OutgoingEvent => ({ topic: 'readings', event })),
      ...anomalies.map((event): OutgoingEvent => ({ topic: 'anomalies', event })),
    ]);
    await vi.waitFor(
      async () => {
        expect((await get<DeviceDto[]>('/api/devices')).body).toHaveLength(4);
        expect((await get<AnomalyEvent[]>('/api/anomalies')).body).toHaveLength(2);
      },
      { timeout: 30_000, interval: 200 },
    );
  });

  afterAll(async () => {
    await Promise.all([api.stop(), writer.stop()]);
    await environment.cleanUp();
  });

  it('lists devices, filtered by site and type', async () => {
    const { body } = await get<DeviceDto[]>('/api/devices?siteId=test-site&type=smart_meter');
    expect(body.map(({ deviceId }) => deviceId)).toEqual(['meter-1', 'meter-2']);
    expect(body[0]).toEqual({
      deviceId: 'meter-1',
      siteId: 'test-site',
      type: 'smart_meter',
      source: 'json',
      firstSeen: at(0).toISOString(),
      lastSeen: at(30).toISOString(),
      online: false,
      latest: { active_power_w: { value: 300, ts: at(30).toISOString() } },
    });
  });

  it('returns series in all resolutions', async () => {
    const path = `/api/devices/meter-1/readings?metric=active_power_w&from=${start.toISOString()}`;
    const raw = await get<SeriesDto>(`${path}&resolution=auto`);
    expect(raw.body).toMatchObject({ resolution: 'raw', unit: 'W', points: [{ avg: 100 }, { avg: 300 }] });
    const minutes = await get<SeriesDto>(`${path}&resolution=1m`);
    expect(minutes.body.points).toEqual([
      { ts: start.toISOString(), avg: 200, min: 100, max: 300, count: 2 },
    ]);
    const hours = await get<SeriesDto>(`${path}&resolution=1h`);
    expect(hours.body.points).toMatchObject([{ avg: 200, count: 2 }]);
  });

  it('adds up the fleet from the averages of its devices', async () => {
    const all = await get<FleetPowerDto>('/api/fleet/power');
    expect(all.body).toEqual({
      resolution: '1m',
      points: [{ ts: start.toISOString(), gridW: 1_250, solarW: 3_000, heatPumpW: 0, evW: 0 }],
    });
    const site = await get<FleetPowerDto>('/api/fleet/power?siteId=other-site');
    expect(site.body.points).toMatchObject([{ gridW: 1_000, solarW: 0 }]);
  });

  it('returns anomalies as they were published, newest first', async () => {
    expect((await get('/api/anomalies?deviceId=meter-1&kind=spike')).body).toEqual(anomalies.toReversed());
    expect((await get('/api/anomalies?limit=1')).body).toHaveLength(1);
    expect((await get('/api/anomalies?kind=flatline')).body).toEqual([]);
  });

  it('reports the state of the pipeline', async () => {
    await vi.waitFor(
      async () => {
        const { body } = await get<PipelineStatusDto>('/api/pipeline');
        expect(body).toMatchObject({ readingsStored: 5, duplicatesSkipped: 0, deadLetters: 0, writerLag: 0 });
        expect(body.ratePerSecond).toBeGreaterThan(0);
      },
      { timeout: 10_000, interval: 500 },
    );
  });

  it.each([
    ['/api/devices/nobody', 404],
    ['/api/devices/nobody/readings?metric=voltage_v', 404],
    ['/api/devices/meter-1/readings', 400],
    ['/api/devices/meter-1/readings?metric=voltage_v&from=yesterday', 400],
    ['/api/devices/meter-1/readings?metric=voltage_v&from=2026-01-02T00:00:00Z&to=2026-01-01T00:00:00Z', 400],
    ['/api/devices/meter-1/readings?metric=voltage_v&from=2026-01-01T00:00:00Z&resolution=raw', 400],
    ['/api/devices?type=toaster', 400],
    ['/api/nothing', 404],
  ])('answers %s with a problem document (%i)', async (path, status) => {
    const response = await get(path);
    expect(response).toMatchObject({ status, body: { status, instance: path.split('?')[0] } });
    expect(response.type).toMatch(/^application\/problem\+json/);
  });

  it('describes its endpoints and parameters', async () => {
    const { body } = await get<{ paths: Record<string, { get: { parameters: { name: string }[] } }> }>(
      '/docs-json',
    );
    const readings = body.paths['/api/devices/{id}/readings'];
    expect(readings?.get.parameters.map(({ name }) => name)).toEqual([
      'id',
      'metric',
      'from',
      'to',
      'resolution',
    ]);
    expect(Object.keys(body.paths)).toHaveLength(7);
  });

  it('streams readings, anomalies and the pipeline state, and frees the client at the end', async () => {
    const connection = new AbortController();
    const response = await fetch(`${api.url}/api/stream`, { signal: connection.signal });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    let received = '';
    const reading = response.body!.pipeThrough(new TextDecoderStream()).pipeTo(
      new WritableStream({
        write: (chunk) => {
          received += chunk;
        },
      }),
    );
    const finished = reading.catch(() => undefined);

    const live = meterReading('meter-1', new Date());
    const anomaly = spike(randomUUID(), 'meter-2', new Date());
    await vi.waitFor(
      async () => {
        // Repeated, because the consumer of the stream may still be joining its group.
        await environment.publisher.publish([
          { topic: 'readings', event: live },
          { topic: 'anomalies', event: anomaly },
        ]);
        expect(received).toMatch(/event: readings\ndata: \[/);
        expect(received).toContain(live.id);
        expect(received).toContain(`event: anomaly\ndata: ${JSON.stringify(anomaly)}`);
        expect(received).toMatch(/event: pipeline\ndata: \{"readingsStored":/);
      },
      { timeout: 20_000, interval: 300 },
    );

    connection.abort();
    await finished;
    await vi.waitFor(async () => {
      const metrics = await (await fetch(`${api.url}/metrics`)).text();
      expect(metrics).toMatch(/^api_stream_clients 0$/m);
    });
  });

  it('keeps battery-powered sensors online for longer than devices with a cable', async () => {
    const seen = new Date(Date.now() - 20 * MINUTE);
    const sensor: ReadingEvent = {
      ...meterReading('eo-0181a3f2', seen, { temperature_c: 21 }),
      type: 'environment_sensor',
      source: 'enocean',
      seq: null,
    };
    await environment.publisher.publish([
      { topic: 'readings', event: sensor },
      { topic: 'readings', event: meterReading('meter-quiet', seen) },
    ]);
    const online = async (id: string) => (await get<DeviceDto>(`/api/devices/${id}`)).body.online;
    await vi.waitFor(
      async () => {
        expect(await online('eo-0181a3f2')).toBe(true);
        expect(await online('meter-quiet')).toBe(false);
      },
      { timeout: 20_000, interval: 200 },
    );
  });

  it('stays ready without Kafka, and only what needs Kafka fails', async () => {
    const config = { ...environment.apiConfig, KAFKA_BROKERS: ['127.0.0.1:1'] };
    const isolated = await startRole(ApiModule.forRoot(config, logger), (app) =>
      configureApi(app, config, logger),
    );
    try {
      const ready = await fetch(`${isolated.url}/health/ready`);
      expect(ready.status).toBe(200);
      expect(await ready.json()).toMatchObject({ status: 'degraded', checks: { database: 'ok' } });
      expect((await fetch(`${isolated.url}/api/devices`)).status).toBe(200);
      expect((await fetch(`${isolated.url}/api/pipeline`)).status).toBe(503);
    } finally {
      await isolated.stop();
    }
  });

  it('is ready while its dependencies are', async () => {
    expect((await get('/health/ready')).body).toEqual({
      status: 'ready',
      checks: { database: 'ok', kafka: 'ok' },
    });
    expect((await get('/health/live')).status).toBe(200);
  });
});

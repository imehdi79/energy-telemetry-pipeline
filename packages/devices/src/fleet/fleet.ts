import { ANOMALY_KINDS, mqttTopic, readingId } from '@etp/contracts';
import type { AnomalyKind, DeviceMessage, EnoceanMessage, ReadingEvent } from '@etp/contracts';
import { decodeTelegram, encodeTelegram } from '../enocean/telegram.js';
import { HOUR_MS } from '../models/time.js';
import { createRandom, seedFrom } from '../prng.js';
import type { Metrics } from '../types.js';
import { ANOMALIES, startAnomaly } from './anomalies.js';
import type { ActiveAnomaly, AnomalyOptions } from './anomalies.js';
import { DEFAULT_DEVICES_PER_SITE, layoutDevices } from './layout.js';
import type { DeviceInfo } from './layout.js';
import { advanceSite, createSiteSpec, initialSiteState, READINGS } from './site-model.js';
import type { SiteSnapshot, SiteSpec, SiteState } from './site-model.js';
import { DEFAULT_SITES } from './sites.js';
import type { Site } from './sites.js';

export interface FleetOptions {
  seed?: number;
  sites?: readonly Site[];
  /** Meter, inverter, heat pump, charger, outdoor sensor, then EnOcean sensors. */
  devicesPerSite?: number;
  /** Faults on purpose. Without this only `inject` creates them. */
  anomalies?: AnomalyOptions;
}

interface FleetMessageBase {
  siteId: string;
  deviceId: string;
  /** The MQTT topic this message belongs on. */
  topic: string;
  /** What the pipeline makes of this message; `receivedAt` equals `ts`. */
  reading: ReadingEvent;
  /** Set when the values were falsified on purpose. */
  anomaly?: AnomalyKind;
}

export type FleetMessage = FleetMessageBase &
  ({ kind: 'json'; message: DeviceMessage } | { kind: 'enocean'; message: EnoceanMessage });

export interface Fleet {
  readonly devices: readonly DeviceInfo[];
  /** One message per device. `now` has to move forward; otherwise there is nothing new to report. */
  tick(now: Date): FleetMessage[];
  /** Starts a fault at the next tick at which some device can show it. */
  inject(kind: AnomalyKind): void;
  /** Unrounded values behind the last tick, by site id. */
  snapshot(siteId: string): SiteSnapshot | undefined;
}

interface SimulatedSite {
  spec: SiteSpec;
  devices: Array<{ info: DeviceInfo; seed: number }>;
  state: SiteState | undefined;
  snapshot: SiteSnapshot | undefined;
}

type Sample = { info: DeviceInfo; metrics: Metrics; anomaly: AnomalyKind | undefined };

function toMessage({ info, metrics, anomaly }: Sample, ts: string, seq: number): FleetMessage {
  const { siteId, deviceId, type } = info;
  const reading = { v: 1, id: readingId(deviceId, ts), siteId, deviceId, type, ts, receivedAt: ts } as const;
  const common = { siteId, deviceId, ...(anomaly && { anomaly }) };
  if (info.kind === 'json') {
    return {
      ...common,
      kind: 'json',
      topic: mqttTopic(siteId, deviceId, 'readings'),
      message: { v: 1, deviceId, type, seq, ts, metrics },
      reading: { ...reading, source: 'json', seq, metrics },
    };
  }
  const { eep, senderId, gatewayId } = info;
  const telegram = encodeTelegram({ eep, senderId, metrics });
  // Decoded again, so that `reading` has the resolution of the radio telegram.
  const decoded = decodeTelegram(telegram, eep);
  if (!decoded.ok) throw new Error(`own telegram of ${deviceId} is unreadable: ${decoded.error}`);
  return {
    ...common,
    kind: 'enocean',
    topic: mqttTopic(siteId, gatewayId, 'enocean'),
    message: { v: 1, gatewayId, eep, receivedAt: ts, telegram },
    reading: { ...reading, source: 'enocean', seq: null, metrics: decoded.metrics },
  };
}

export function createFleet({
  seed = 1,
  sites = DEFAULT_SITES,
  devicesPerSite = DEFAULT_DEVICES_PER_SITE,
  anomalies,
}: FleetOptions = {}): Fleet {
  const devices = layoutDevices(
    sites.map((site) => site.id),
    devicesPerSite,
  );
  const roles = new Set(devices.map((device) => device.role));
  const simulated = sites.map((site): SimulatedSite => ({
    spec: createSiteSpec(site, seed, roles),
    devices: devices
      .filter((device) => device.siteId === site.id)
      .map((info) => ({ info, seed: seedFrom(seed, info.deviceId) })),
    state: undefined,
    snapshot: undefined,
  }));
  const random = createRandom(seedFrom(seed, 'anomalies'));
  const kinds = anomalies?.kinds ?? ANOMALY_KINDS;
  const active = new Map<string, ActiveAnomaly>();
  let pending: AnomalyKind[] = [];
  let lastTick: number | undefined;
  let seq = 0;

  function sampleSite(site: SimulatedSite, timeMs: number): Sample[] {
    const { state, snapshot } = advanceSite(
      site.spec,
      site.state ?? initialSiteState(site.spec, timeMs),
      timeMs,
    );
    site.state = state;
    site.snapshot = snapshot;
    return site.devices.map(({ info, seed: deviceSeed }) => ({
      info,
      metrics: READINGS[info.role]({ spec: site.spec, state, snapshot, deviceSeed }),
      anomaly: undefined,
    }));
  }

  function scheduleAnomalies(samples: readonly Sample[], nowMs: number, elapsedMs: number): void {
    if (anomalies && kinds.length > 0 && random() < (anomalies.perHour * elapsedMs) / HOUR_MS) {
      pending.push(kinds[Math.floor(random() * kinds.length)]!);
    }
    pending = pending.filter((kind) => {
      // Only JSON devices: a falsified value might not fit into a radio telegram.
      const candidates = samples
        .filter(({ info }) => info.kind === 'json' && !active.has(info.deviceId))
        .map(({ info, metrics }) => ({ deviceId: info.deviceId, type: info.type, metrics }));
      const anomaly = startAnomaly(kind, candidates, nowMs, random);
      if (anomaly) active.set(anomaly.deviceId, anomaly);
      return anomaly === undefined;
    });
  }

  function applyAnomaly(sample: Sample, nowMs: number): Sample {
    const anomaly = active.get(sample.info.deviceId);
    if (!anomaly) return sample;
    if (nowMs >= anomaly.untilMs) active.delete(anomaly.deviceId);
    const { possible, apply } = ANOMALIES[anomaly.kind];
    if (possible && !possible(sample.metrics)) return sample;
    return { ...sample, metrics: apply(sample.metrics, anomaly), anomaly: anomaly.kind };
  }

  return {
    devices,
    tick(now) {
      const timeMs = now.getTime();
      if (lastTick !== undefined && timeMs <= lastTick) return [];
      const samples = simulated.flatMap((site) => sampleSite(site, timeMs));
      scheduleAnomalies(samples, timeMs, timeMs - (lastTick ?? timeMs));
      lastTick = timeMs;
      const ts = now.toISOString();
      const messages = samples.map((sample) => toMessage(applyAnomaly(sample, timeMs), ts, seq));
      seq++;
      return messages;
    },
    inject(kind) {
      pending.push(kind);
    },
    snapshot: (siteId) => simulated.find(({ spec }) => spec.site.id === siteId)?.snapshot,
  };
}

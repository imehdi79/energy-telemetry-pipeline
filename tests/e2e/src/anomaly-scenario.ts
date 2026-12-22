import { mqttTopic } from '@etp/contracts';
import type { AnomalyKind, DeviceMessage, DeviceType, Metric } from '@etp/contracts';
import type { Publisher } from '@etp/simulator';
import { setTimeout as sleep } from 'node:timers/promises';

interface FaultyDevice {
  kind: AnomalyKind;
  metric: Metric;
  type: DeviceType;
  /** Readings before `FAULT_STARTS` are normal. */
  metrics(index: number, faulty: boolean): DeviceMessage['metrics'];
}

const READINGS = 60;
const FAULT_STARTS = 20;
/** Device time. Ten minutes of history pass in a few seconds. */
const STEP_MS = 10_000;
/** Long enough that readings of one device do not overtake each other on ingest's parallel connections. */
const PACE_MS = 50;

/** A small, repeatable movement, so that healthy values never stand still. */
const wobble = (index: number) => ((index * 7) % 10) / 10;

const DEVICES: readonly FaultyDevice[] = [
  {
    kind: 'spike',
    metric: 'voltage_v',
    type: 'smart_meter',
    metrics: (i) => ({ voltage_v: i === FAULT_STARTS ? 330 : 230 + wobble(i) }),
  },
  {
    kind: 'flatline',
    metric: 'voltage_v',
    type: 'smart_meter',
    metrics: (i, faulty) => ({ voltage_v: faulty ? 230.4 : 230 + wobble(i) }),
  },
  {
    kind: 'low_cop',
    metric: 'thermal_power_w',
    type: 'heat_pump',
    metrics: (i, faulty) => ({
      electrical_power_w: 2_000 + i,
      thermal_power_w: faulty ? 1_800 : 8_000 + i,
    }),
  },
  {
    kind: 'grid_frequency',
    metric: 'frequency_hz',
    type: 'smart_meter',
    metrics: (i, faulty) => ({ frequency_hz: (faulty ? 49.5 : 50) + wobble(i) / 100 }),
  },
];

export interface ExpectedAnomaly {
  deviceId: string;
  kind: AnomalyKind;
  metric: Metric;
}

/** Sends four devices, each with one kind of fault, and says what the detector has to find. */
export async function sendAnomalies(publisher: Publisher, runId: string): Promise<ExpectedAnomaly[]> {
  const siteId = `run-${runId}-faults`;
  const startMs = Date.now() - READINGS * STEP_MS;
  const devices = DEVICES.map((device) => ({ ...device, deviceId: `${siteId}-${device.kind}` }));
  for (let index = 0; index < READINGS; index++) {
    const ts = new Date(startMs + index * STEP_MS).toISOString();
    for (const { deviceId, type, metrics } of devices) {
      const message: DeviceMessage = {
        v: 1,
        deviceId,
        type,
        seq: index,
        ts,
        metrics: metrics(index, index >= FAULT_STARTS),
      };
      await publisher.send(mqttTopic(siteId, deviceId, 'readings'), JSON.stringify(message));
    }
    await sleep(PACE_MS);
  }
  await publisher.drain();
  return devices.map(({ deviceId, kind, metric }) => ({ deviceId, kind, metric }));
}

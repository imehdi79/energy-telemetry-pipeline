import type { AnomalyKind, ReadingEvent } from '@etp/contracts';
import { createFleet, createRandom } from '@etp/devices';
import type { Fleet, FleetMessage } from '@etp/devices';
import { RequestError } from '../source';
import type { AnomalyQuery, DataSource, StreamHandlers, TimeRange } from '../source';
import { PipelineCounters } from './counters';
import { Detector } from './detector';
import { DAY_MS, HOUR_MS, MINUTE_MS } from './history';
import { corrupt, parseMessage } from './intake';
import type { WireMessage } from './intake';
import { DemoStore } from './store';

const SECOND_MS = 1000;
export const TICK_MS = 5 * SECOND_MS;

/** Older history is coarse, the last hours are fine enough to show a minimum and maximum per minute. */
const BACKFILL: { ago: number; stepMs: number }[] = [
  { ago: 7 * DAY_MS, stepMs: 10 * MINUTE_MS },
  { ago: DAY_MS + HOUR_MS, stepMs: 30 * SECOND_MS },
  { ago: HOUR_MS, stepMs: TICK_MS },
];

/** Faults in the generated history. The browser's own detector still has to find them. */
const PAST_FAULTS: { ago: number; kind: AnomalyKind }[] = [
  { ago: 22.4 * HOUR_MS, kind: 'grid_frequency' },
  { ago: 19.1 * HOUR_MS, kind: 'low_cop' },
  { ago: 15.7 * HOUR_MS, kind: 'spike' },
  { ago: 11.2 * HOUR_MS, kind: 'spike' },
  { ago: 8.5 * HOUR_MS, kind: 'flatline' },
  { ago: 5.3 * HOUR_MS, kind: 'low_cop' },
  { ago: 2.6 * HOUR_MS, kind: 'grid_frequency' },
  { ago: 0.4 * HOUR_MS, kind: 'spike' },
];

const LIVE_FAULTS: AnomalyKind[] = ['spike', 'grid_frequency', 'spike', 'flatline'];
const FIRST_LIVE_FAULT_MS = 20 * SECOND_MS;
const LIVE_FAULT_EVERY_MS = 150 * SECOND_MS;

/** One sensor falls silent, as a radio sensor with an empty battery does, so "offline" has an example. */
const SILENT_SINCE_MS = 3 * HOUR_MS;

const DUPLICATE_SHARE = 0.02;
const CORRUPT_SHARE = 0.005;
/** A tab in the background gets few timer calls. A longer pause than this is filled in afterwards. */
const LONGEST_PAUSE_MS = 3 * TICK_MS;
const REMEMBERED_IDS = 5000;

export interface DemoOptions {
  now?: () => number;
  seed?: number;
}

/** The whole pipeline in one browser tab: devices, broker, validation, detector and storage. */
export class DemoDataSource implements DataSource {
  readonly kind = 'demo';

  private readonly now: () => number;
  private readonly random: () => number;
  private readonly fleet: Fleet;
  private readonly store: DemoStore;
  private readonly counters: PipelineCounters;
  private readonly detector = new Detector();
  private readonly startedAt: number;
  private readonly silentDeviceId: string | undefined;
  private readonly seen = new Set<string>();
  private readonly listeners = new Set<StreamHandlers>();
  private readonly ready: Promise<void>;
  private queue: WireMessage[][] = [];
  private lastTick = 0;
  private liveFaults = 0;

  constructor({ now = Date.now, seed = 7 }: DemoOptions = {}) {
    this.now = now;
    this.random = createRandom(seed);
    this.fleet = createFleet({ seed });
    this.startedAt = now();
    this.store = new DemoStore(this.fleet.devices);
    this.counters = new PipelineCounters(this.random);
    this.silentDeviceId = this.fleet.devices.findLast((device) => device.kind === 'enocean')?.deviceId;
    this.ready = this.backfill();
  }

  async devices() {
    await this.ready;
    return this.store.listDevices(this.now());
  }

  async device(deviceId: string) {
    const device = (await this.devices()).find((candidate) => candidate.deviceId === deviceId);
    if (!device) throw new RequestError(`There is no device "${deviceId}".`, 404);
    return device;
  }

  async readings(...[deviceId, metric, range]: Parameters<DataSource['readings']>) {
    await this.ready;
    const series = this.store.series(deviceId, metric, range);
    if (!series) throw new RequestError(`"${deviceId}" does not report this metric.`, 404);
    return series;
  }

  async fleetPower(range: TimeRange, siteId?: string) {
    await this.ready;
    return this.store.fleetPower(range, siteId);
  }

  async anomalies(query: AnomalyQuery) {
    await this.ready;
    return this.store.anomalies(query);
  }

  async pipeline() {
    await this.ready;
    return this.counters.status(this.now());
  }

  subscribe(handlers: StreamHandlers): () => void {
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    handlers.onStatus({ state: 'connecting' });
    void this.ready.then(() => {
      if (stopped) return;
      this.listeners.add(handlers);
      handlers.onStatus({ state: 'open' });
      handlers.onPipeline(this.counters.status(this.now()));
      timer = setInterval(() => this.advance(), SECOND_MS);
    });
    return () => {
      stopped = true;
      clearInterval(timer);
      this.listeners.delete(handlers);
    };
  }

  /** Works in slices, so the page can paint its loading state meanwhile. */
  private async backfill(): Promise<void> {
    const faults = [...PAST_FAULTS];
    let time = this.startedAt - BACKFILL[0]!.ago;
    let ticks = 0;
    for (const [index, { stepMs }] of BACKFILL.entries()) {
      const end = this.startedAt - (BACKFILL[index + 1]?.ago ?? 0);
      for (; time < end; time += stepMs) {
        while (faults[0] && time >= this.startedAt - faults[0].ago) this.fleet.inject(faults.shift()!.kind);
        this.record(this.fleet.tick(new Date(time)));
        ticks += 1;
        if (ticks % 200 === 0) await new Promise((resolve) => setTimeout(resolve));
      }
    }
    this.lastTick = time - BACKFILL.at(-1)!.stepMs;
  }

  /** History skips the message parsing: these readings come from the same models, already decoded. */
  private record(messages: FleetMessage[]): void {
    if (messages.length === 0) return;
    let values = 0;
    for (const { deviceId, reading } of messages) {
      if (this.isSilent(deviceId, Date.parse(reading.ts))) continue;
      this.store.addReading(reading);
      // Ten minutes between two readings are too coarse for the rules, so they start with the last day.
      if (Date.parse(reading.ts) > this.startedAt - DAY_MS - HOUR_MS) {
        for (const anomaly of this.detector.process(reading, reading.receivedAt))
          this.store.addAnomaly(anomaly);
      }
      values += Object.keys(reading.metrics).length;
    }
    this.counters.addStored(values, Date.parse(messages[0]!.reading.ts));
  }

  /** Once a second: the devices report every five seconds, one site after the other. */
  private advance(): void {
    const now = this.now();
    if (now - this.lastTick > LONGEST_PAUSE_MS) this.catchUp(now);
    if (now - this.lastTick >= TICK_MS) {
      this.lastTick = now;
      this.scheduleFault(now);
      this.queue.push(...this.transmit(this.fleet.tick(new Date(now))));
    }
    const batch = this.queue.shift();
    if (batch) this.receive(batch, now);
    this.counters.step();
    const status = this.counters.status(now);
    for (const listener of this.listeners) listener.onPipeline(status);
  }

  private catchUp(now: number): void {
    const step = Math.max(TICK_MS, Math.min(MINUTE_MS, (now - this.lastTick) / 500));
    for (let time = this.lastTick + step; time < now - TICK_MS; time += step) {
      this.record(this.fleet.tick(new Date(time)));
      this.lastTick = time;
    }
  }

  private scheduleFault(now: number): void {
    const due = this.startedAt + FIRST_LIVE_FAULT_MS + this.liveFaults * LIVE_FAULT_EVERY_MS;
    if (now < due) return;
    this.fleet.inject(LIVE_FAULTS[this.liveFaults % LIVE_FAULTS.length]!);
    this.liveFaults = Math.floor((now - this.startedAt - FIRST_LIVE_FAULT_MS) / LIVE_FAULT_EVERY_MS) + 1;
  }

  /** One batch per site. Some messages are sent twice and a few arrive broken, as on a real network. */
  private transmit(messages: FleetMessage[]): WireMessage[][] {
    const heard = messages.filter(
      ({ deviceId, reading }) => !this.isSilent(deviceId, Date.parse(reading.ts)),
    );
    return [...Map.groupBy(heard, (message) => message.siteId).values()].map((site) =>
      site.flatMap(({ topic, message }) => {
        const wire = { topic, payload: JSON.stringify(message) };
        const sent = [wire];
        if (this.random() < DUPLICATE_SHARE) sent.push(wire);
        if (this.random() < CORRUPT_SHARE) sent.push(corrupt(wire));
        return sent;
      }),
    );
  }

  private receive(batch: WireMessage[], now: number): void {
    const receivedAt = new Date(now).toISOString();
    const events: ReadingEvent[] = [];
    let stored = 0;
    for (const wire of batch) {
      const verdict = parseMessage(wire, receivedAt);
      if (!verdict.ok) {
        this.counters.addDeadLetter();
        continue;
      }
      const { event } = verdict;
      const values = Object.keys(event.metrics).length;
      if (this.isDuplicate(event.id)) {
        this.counters.addDuplicate(values);
        continue;
      }
      this.store.addReading(event);
      stored += values;
      events.push(event);
    }
    this.counters.addStored(stored, now);
    const anomalies = events.flatMap((event) => this.detector.process(event, receivedAt));
    for (const anomaly of anomalies) this.store.addAnomaly(anomaly);
    for (const listener of this.listeners) {
      listener.onReadings(events);
      for (const anomaly of anomalies) listener.onAnomaly(anomaly);
    }
  }

  private isDuplicate(id: string): boolean {
    if (this.seen.has(id)) return true;
    this.seen.add(id);
    // A set keeps its insertion order, so the first entry is the oldest.
    if (this.seen.size > REMEMBERED_IDS) this.seen.delete(this.seen.values().next().value!);
    return false;
  }

  private isSilent(deviceId: string, time: number): boolean {
    return deviceId === this.silentDeviceId && time > this.startedAt - SILENT_SINCE_MS;
  }
}

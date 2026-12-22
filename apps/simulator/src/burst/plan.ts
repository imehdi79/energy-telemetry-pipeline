import type { DlqReason, ReadingEvent } from '@etp/contracts';
import { createFleet, sitesNamed } from '@etp/devices';
import type { FleetMessage } from '@etp/devices';
import { corrupt, toPublication } from '../faults.js';
import type { Publication } from '../faults.js';

export interface BurstOptions {
  /** Part of every site id, so that one run can be told from everything else in the system. */
  runId: string;
  /** Distinct valid messages. Duplicates and malformed ones come on top. */
  messages: number;
  /** Share of the valid messages that is sent a second time. */
  duplicates: number;
  /** Malformed messages, as a share of the valid ones. */
  malformed: number;
  sites: number;
  devicesPerSite: number;
  seed: number;
  /** Timestamps of the first and the last message. */
  fromMs: number;
  toMs: number;
}

export interface PlannedMessage extends Publication {
  kind: 'normal' | 'duplicate' | 'malformed';
  /** Device time of the message. A live run sends it at exactly this moment. */
  dueMs: number;
}

export interface BurstManifest {
  /** Enough to create the same plan again. */
  options: BurstOptions;
  siteIds: string[];
  deviceIds: string[];
  from: string;
  to: string;
  /** Everything put on the wire. */
  published: number;
  /** Messages that pass validation, duplicates included. */
  accepted: number;
  uniqueMessages: number;
  duplicateMessages: number;
  /** Distinct (device, metric, time) rows that must exist afterwards. */
  expectedRows: number;
  /** Values that arrive a second time; more if a service is restarted meanwhile. */
  duplicateValues: number;
  deadLetters: Partial<Record<DlqReason, number>>;
}

export interface BurstPlan {
  manifest: BurstManifest;
  messages: PlannedMessage[];
  readings: ReadingEvent[];
}

/** A duplicate follows this many messages after the original, so it usually lands in another batch. */
const DUPLICATE_DISTANCE = 1_500;

export function burstSites(runId: string, count: number) {
  return sitesNamed(count).map((site) => ({ ...site, id: `run-${runId}-${site.id}` }));
}

/** True for every n-th index such that `share` of all indexes is hit, evenly spread. */
function isPicked(index: number, share: number): boolean {
  return Math.floor((index + 1) * share) > Math.floor(index * share);
}

function takeMessages(options: BurstOptions): { sent: FleetMessage[]; deviceIds: string[] } {
  const { runId, messages, sites, devicesPerSite, seed, fromMs, toMs } = options;
  const fleet = createFleet({ seed, devicesPerSite, sites: burstSites(runId, sites) });
  const ticks = Math.ceil(messages / fleet.devices.length);
  const span = toMs - fromMs;
  if (span < ticks - 1) {
    throw new RangeError(`${ticks} readings per device do not fit into ${span} ms with distinct timestamps`);
  }
  const sent: FleetMessage[] = [];
  for (let tick = 0; tick < ticks; tick++) {
    const at = fromMs + (ticks === 1 ? 0 : Math.floor((span * tick) / (ticks - 1)));
    sent.push(...fleet.tick(new Date(at)));
  }
  return { sent: sent.slice(0, messages), deviceIds: fleet.devices.map((device) => device.deviceId) };
}

function countValues(readings: readonly ReadingEvent[]): number {
  return readings.reduce((sum, { metrics }) => sum + Object.keys(metrics).length, 0);
}

/** Decides everything in advance: what is sent, in which order, and what has to be in the database then. */
export function planBurst(options: BurstOptions): BurstPlan {
  const { sent, deviceIds } = takeMessages(options);
  const messages: PlannedMessage[] = [];
  const deadLetters: Partial<Record<DlqReason, number>> = {};
  const repeated: FleetMessage[] = [];
  let pending: Array<{ message: FleetMessage; after: number }> = [];

  const repeat = ({ message }: { message: FleetMessage }, dueMs: number) => {
    messages.push({ ...toPublication(message), kind: 'duplicate', dueMs });
  };

  sent.forEach((message, index) => {
    const dueMs = Date.parse(message.reading.ts);
    messages.push({ ...toPublication(message), kind: 'normal', dueMs });
    if (isPicked(index, options.duplicates)) {
      repeated.push(message);
      pending.push({ message, after: index + DUPLICATE_DISTANCE });
    }
    if (isPicked(index, options.malformed)) {
      const { reason, ...publication } = corrupt(message, Math.floor(index * options.malformed));
      messages.push({ ...publication, kind: 'malformed', dueMs });
      deadLetters[reason] = (deadLetters[reason] ?? 0) + 1;
    }
    while (pending[0] && pending[0].after <= index) repeat(pending.shift()!, dueMs);
  });
  for (const item of pending) repeat(item, options.toMs);
  pending = [];

  const readings = sent.map((message) => message.reading);
  return {
    messages,
    readings,
    manifest: {
      options,
      siteIds: burstSites(options.runId, options.sites).map((site) => site.id),
      deviceIds,
      from: readings[0]!.ts,
      to: readings.at(-1)!.ts,
      published: messages.length,
      accepted: sent.length + repeated.length,
      uniqueMessages: sent.length,
      duplicateMessages: repeated.length,
      expectedRows: countValues(readings),
      duplicateValues: countValues(repeated.map((message) => message.reading)),
      deadLetters,
    },
  };
}

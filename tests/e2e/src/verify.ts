/**
 * Sends an exactly known set of messages through the running stack, with duplicates and broken ones among
 * them, and checks that exactly the right rows, dead letters and anomalies come out at the other end.
 *
 *   VERIFY_MESSAGES  valid messages, default 20000
 */
import { planBurst, sendBurst } from '@etp/simulator';
import type { BurstPlan } from '@etp/simulator';
import { sendAnomalies } from './anomaly-scenario.js';
import type { ExpectedAnomaly } from './anomaly-scenario.js';
import { api } from './support/api.js';
import { Checks } from './support/checks.js';
import { Database } from './support/database.js';
import { countByReason, readDeadLetters } from './support/dead-letters.js';
import { poll } from './support/polling.js';
import { withPublisher } from './support/publisher.js';
import { compareRows, rowsOf } from './support/rows.js';
import { newRunId, numberFromEnv } from './support/settings.js';

function plan(runId: string): BurstPlan {
  const toMs = Date.now();
  return planBurst({
    runId,
    messages: numberFromEnv('VERIFY_MESSAGES', 20_000),
    duplicates: 0.02,
    malformed: 0.005,
    sites: 5,
    devicesPerSite: 11,
    seed: 1,
    fromMs: toMs - 60 * 60_000,
    toMs,
  });
}

async function verifyDatabase(database: Database, { manifest, readings }: BurstPlan): Promise<void> {
  const checks = new Checks('Database');
  await database.waitForRows(manifest, manifest.expectedRows);
  const actual = await database.rows(manifest);
  const { missing, unexpected, wrongValue, double } = compareRows(rowsOf(readings), actual);
  checks.equal('rows', actual.length, manifest.expectedRows);
  for (const [name, keys] of Object.entries({ missing, unexpected, wrongValue, double })) {
    checks.that(name, keys.length === 0, [String(keys.length), ...keys.slice(0, 3)].join(' | '));
  }
  checks.finish();
}

async function verifyDuplicates(database: Database, before: number, expected: number): Promise<void> {
  const checks = new Checks('Duplicates');
  // Repeated messages come last in the burst, so the rows can be complete before the counter is.
  const { duplicates } = await poll(
    () => database.totals(),
    (totals) => totals.duplicates - before >= expected,
    { timeoutMs: 60_000 },
  );
  const skipped = duplicates - before;
  checks.that(
    'skipped by the primary key',
    skipped >= expected,
    `${skipped} values, at least ${expected} sent`,
  );
  checks.finish();
}

async function verifyDeadLetters({ manifest }: BurstPlan): Promise<void> {
  const checks = new Checks('Dead letters');
  const expected = Object.values(manifest.deadLetters).reduce((sum, count) => sum + count, 0);
  const letters = await readDeadLetters(manifest.options.runId, expected);
  checks.equal('by reason', countByReason(letters), manifest.deadLetters);
  checks.finish();
}

async function verifyApi({ manifest, readings }: BurstPlan): Promise<void> {
  const checks = new Checks('API');
  const siteId = manifest.siteIds[0]!;
  const expectedIds = [...new Set(readings.filter((r) => r.siteId === siteId).map((r) => r.deviceId))].sort();
  const devices = await api.devices(siteId);
  checks.equal('devices of a site', devices.map((device) => device.deviceId).sort(), expectedIds);

  const meterId = `${siteId}-meter-1`;
  // `to` is exclusive.
  const end = new Date(Date.parse(manifest.to) + 1).toISOString();
  const { points } = await api.rawSeries(meterId, 'active_power_w', manifest.from, end);
  const expected = readings.filter((r) => r.deviceId === meterId).map((r) => r.metrics.active_power_w);
  const actual = points.map((point) => point.avg);
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  checks.that('raw series', same, `${actual.length} points, ${expected.length} expected`);

  const status = await api.pipeline();
  checks.that('pipeline status', status.readingsStored >= manifest.expectedRows, JSON.stringify(status));
  checks.finish();
}

async function verifyAnomalies(expected: readonly ExpectedAnomaly[]): Promise<void> {
  const checks = new Checks('Anomalies');
  for (const { deviceId, kind, metric } of expected) {
    const found = await poll(
      () => api.anomalies(deviceId),
      (events) => events.length > 0,
      { timeoutMs: 60_000 },
    );
    checks.equal(
      kind,
      found.map((event) => ({ kind: event.kind, metric: event.metric })),
      [{ kind, metric }],
    );
  }
  checks.finish();
}

const database = new Database();
try {
  const runId = newRunId();
  const burst = plan(runId);
  const before = await database.totals();
  await withPublisher(runId, async (publisher) => {
    const { published, uniqueMessages, duplicateMessages } = burst.manifest;
    const { seconds } = await sendBurst(publisher, burst.messages);
    console.log(
      `Run ${runId}: ${published} messages in ${seconds.toFixed(1)} s ` +
        `(${uniqueMessages} valid, ${duplicateMessages} of them twice)`,
    );
  });
  await verifyDatabase(database, burst);
  await verifyDuplicates(database, before.duplicates, burst.manifest.duplicateValues);
  await verifyDeadLetters(burst);
  await verifyApi(burst);
  // Only now, with empty queues: while ingest works through a backlog, its parallel connections can reorder
  // the readings of a device, and the detector ignores readings that are older than the last one.
  await verifyAnomalies(
    await withPublisher(`${runId}-faults`, (publisher) => sendAnomalies(publisher, runId)),
  );
} finally {
  await database.close();
}

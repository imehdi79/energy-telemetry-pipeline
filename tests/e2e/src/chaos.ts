/**
 * Kills a service with SIGKILL while devices keep sending, and checks that every accepted reading is stored
 * exactly once. Each scenario has two rounds of two kills: the second one hits the service as soon as it is
 * back and works through its backlog, which is when most is in flight.
 *
 *   pnpm --filter @etp/e2e chaos                  writer, ingest and kafka, one after another
 *   pnpm --filter @etp/e2e chaos writer           only one of them
 *
 *   CHAOS_KILL_CMD, CHAOS_START_CMD  shell commands; $SERVICE is the service. Default: Docker Compose
 *   CHAOS_RATE                       messages per second, default 300
 *   CHAOS_SECONDS                    length of one scenario, default 60; Kafka gets 2.5 times as long
 */
import { planBurst, sendBurst } from '@etp/simulator';
import type { BurstPlan } from '@etp/simulator';
import { setTimeout as sleep } from 'node:timers/promises';
import { Checks } from './support/checks.js';
import { Database } from './support/database.js';
import { countByReason, readDeadLetters } from './support/dead-letters.js';
import { poll } from './support/polling.js';
import { withPublisher } from './support/publisher.js';
import { compareRows, rowsOf } from './support/rows.js';
import { newRunId, numberFromEnv } from './support/settings.js';
import { shell } from './support/shell.js';

const KILL = process.env.CHAOS_KILL_CMD || 'docker compose kill -s SIGKILL "$SERVICE"';
const START = process.env.CHAOS_START_CMD || 'docker compose start "$SERVICE"';
const RATE = numberFromEnv('CHAOS_RATE', 300);
const SECONDS = numberFromEnv('CHAOS_SECONDS', 60);

const SERVICES = ['writer', 'ingest', 'kafka'];
/** Parts of the scenario after which a round starts. */
const ROUNDS_AT = [0.15, 0.6];
const KILLS_PER_ROUND = 2;
/**
 * A broker starts in about 10 seconds, and then the consumer group waits up to 10 more for members it still
 * believes in. All four kills have to fit into the time in which messages arrive.
 */
const LENGTH_FACTOR: Record<string, number> = { kafka: 2.5 };
const DOWN_MS = 3_000;
const LEAD_MS = 1_000;

function plan(runId: string, seconds: number): BurstPlan {
  const fromMs = Date.now() + LEAD_MS;
  return planBurst({
    runId,
    messages: Math.round(RATE * seconds),
    // No deliberate duplicates: every one that is skipped comes from a repeated delivery.
    duplicates: 0,
    malformed: 0.01,
    sites: 5,
    devicesPerSite: 11,
    seed: 1,
    fromMs,
    toMs: fromMs + seconds * 1000,
  });
}

/** From the end of the start command until the first new row, in milliseconds. */
async function killAndRestart(service: string, database: Database, { manifest }: BurstPlan): Promise<number> {
  await shell(KILL, service);
  await sleep(DOWN_MS);
  const before = await database.countRows(manifest);
  await shell(START, service);
  const startedAt = Date.now();
  await poll(
    () => database.countRows(manifest),
    (count) => count > before,
    { timeoutMs: 120_000, everyMs: 100 },
  );
  return Date.now() - startedAt;
}

async function runScenario(service: string, database: Database): Promise<void> {
  const runId = newRunId();
  const seconds = SECONDS * (LENGTH_FACTOR[service] ?? 1);
  const burst = plan(runId, seconds);
  const { manifest } = burst;
  const checks = new Checks(`Kill ${service} while ${RATE} messages/s arrive (run ${runId})`);
  const before = await database.totals();

  const recoveries: number[] = [];
  let killedUnderLoad = 0;
  const disturb = async () => {
    for (const share of ROUNDS_AT) {
      const dueMs = manifest.options.fromMs + share * seconds * 1000;
      await sleep(Math.max(0, dueMs - Date.now()));
      for (let kill = 0; kill < KILLS_PER_ROUND; kill++) {
        if (Date.now() < manifest.options.toMs) killedUnderLoad++;
        recoveries.push(await killAndRestart(service, database, burst));
      }
    }
  };
  const [sent] = await withPublisher(runId, (publisher) =>
    Promise.all([sendBurst(publisher, burst.messages, { live: true }), disturb()]),
  );
  await database.waitForRows(manifest, manifest.expectedRows, 100);
  const lastStored = await database.lastStoredAt(manifest);
  const drainedMs = Math.max(0, lastStored.getTime() - Date.parse(sent.finishedAt));

  const { missing, unexpected, wrongValue, double } = compareRows(
    rowsOf(burst.readings),
    await database.rows(manifest),
  );
  checks.equal('kills while messages arrived', killedUnderLoad, ROUNDS_AT.length * KILLS_PER_ROUND);
  checks.equal('lost values', missing.length, 0);
  checks.equal('double values', double.length, 0);
  checks.equal('wrong or unexpected values', wrongValue.length + unexpected.length, 0);

  const expectedLetters = Object.values(manifest.deadLetters).reduce((sum, count) => sum + count, 0);
  const letters = await readDeadLetters(runId, expectedLetters);
  // The dead-letter topic has no key to skip repeats with, so there "at least once" is the promise.
  const distinct = new Map(letters.map((letter) => [letter.source.topic + letter.payloadBase64, letter]));
  checks.equal('dead letters by reason', countByReason([...distinct.values()]), manifest.deadLetters);

  const after = await database.totals();
  checks.note(`${manifest.expectedRows} values expected and compared one by one`);
  checks.note(`${after.duplicates - before.duplicates} values arrived again and were skipped`);
  checks.note(`${letters.length - distinct.size} dead letters written more than once`);
  checks.note(
    `first new row after a restart: ${recoveries.map((ms) => `${(ms / 1000).toFixed(1)} s`).join(', ')}`,
  );
  checks.note(`complete ${(drainedMs / 1000).toFixed(1)} s after the last message`);
  checks.finish();
}

const requested = process.argv.slice(2).filter((argument) => argument !== '--');
const database = new Database();
try {
  for (const service of requested.length > 0 ? requested : SERVICES) await runScenario(service, database);
} finally {
  await database.close();
}

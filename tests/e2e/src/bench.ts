/**
 * Two separate measurements, because a system under full load has no meaningful latency, only a queue.
 *
 * Throughput: a fixed number of valid messages is published as fast as the broker takes them. The clock runs
 * from the first publish to the last row stored, so it covers the slowest part of the chain and not just the
 * speed of the publisher. The first run is a warm-up and is reported but not counted; the result is the median
 * of the others.
 *
 * Latency: a live fleet at a moderate, constant rate. Each value counts from its device timestamp, which is
 * the moment it is sent, until another connection can read it from the database. See latency.ts.
 *
 * Load generator, observer and all services share one machine, so the numbers are lower than on separate
 * ones. Stop the `simulator` service first, or its traffic is part of the load.
 *
 *   BENCH_MESSAGES  messages per throughput run, default 50000
 *   BENCH_RUNS      counted runs, default 3
 *   BENCH_RATE      messages per second for the latency run, default 200
 *   BENCH_SECONDS   length of the latency run, default 60
 */
import { planBurst, sendBurst } from '@etp/simulator';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { observeLatencies } from './latency.js';
import { Database } from './support/database.js';
import { machine } from './support/machine.js';
import { withPublisher } from './support/publisher.js';
import { newRunId, numberFromEnv } from './support/settings.js';
import { percentile } from './support/statistics.js';

const OUTPUT = fileURLToPath(new URL('../../../out/', import.meta.url));
const FLEET = { sites: 10, devicesPerSite: 11, seed: 1, duplicates: 0, malformed: 0 };

interface ThroughputRun {
  messages: number;
  values: number;
  seconds: number;
  publishSeconds: number;
  messagesPerSecond: number;
  valuesPerSecond: number;
}

async function measureThroughput(database: Database, messages: number): Promise<ThroughputRun> {
  const runId = newRunId();
  const toMs = Date.now();
  const { manifest, messages: planned } = planBurst({
    ...FLEET,
    runId,
    messages,
    fromMs: toMs - 60 * 60_000,
    toMs,
  });
  const sent = await withPublisher(runId, (publisher) => sendBurst(publisher, planned));
  const stored = await database.waitForRows(manifest, manifest.expectedRows);
  if (stored !== manifest.expectedRows) {
    throw new Error(`${stored} of ${manifest.expectedRows} values were stored`);
  }
  // The time in the rows is more exact than the moment at which polling noticed the last one.
  const lastStored = await database.lastStoredAt(manifest);
  const seconds = (lastStored.getTime() - Date.parse(sent.startedAt)) / 1000;
  return {
    messages,
    values: manifest.expectedRows,
    seconds,
    publishSeconds: sent.seconds,
    messagesPerSecond: Math.round(messages / seconds),
    valuesPerSecond: Math.round(manifest.expectedRows / seconds),
  };
}

async function measureLatency(database: Database, rate: number, seconds: number) {
  const runId = newRunId();
  const fromMs = Date.now() + 2_000;
  const plan = planBurst({
    ...FLEET,
    runId,
    messages: Math.round(rate * seconds),
    fromMs,
    toMs: fromMs + seconds * 1000,
  });
  const [, latencies] = await withPublisher(runId, (publisher) =>
    Promise.all([sendBurst(publisher, plan.messages, { live: true }), observeLatencies(database, plan)]),
  );
  return {
    rate,
    seconds,
    values: latencies.length,
    p50Ms: percentile(latencies, 0.5),
    p95Ms: percentile(latencies, 0.95),
    p99Ms: percentile(latencies, 0.99),
    maxMs: latencies.at(-1)!,
  };
}

const format = (value: number) => value.toLocaleString('en-US');

function toMarkdown(result: BenchResult): string {
  const { machine: host, throughput, latency } = result;
  const row = (name: string, run: ThroughputRun) =>
    `| ${name} | ${format(run.messages)} | ${format(run.values)} | ${run.seconds.toFixed(1)} s | ` +
    `${format(run.messagesPerSecond)} | ${format(run.valuesPerSecond)} |`;
  return `# Benchmark

${result.measuredAt.slice(0, 10)}, ${host.cpu}, ${host.cores} cores, ${host.memoryGb} GB RAM, ${host.platform},
Node.js ${host.node}. Load generator and all services on this one machine.

## Throughput

From the first publish to the last row stored.

| Run | Messages | Values | Time | Messages/s | Values/s |
| --- | -------: | -----: | ---: | ---------: | -------: |
${[row('warm-up', throughput.warmUp), ...throughput.runs.map((run, i) => row(String(i + 1), run))].join('\n')}

Median: **${format(throughput.median.messagesPerSecond)} messages/s, ${format(throughput.median.valuesPerSecond)} values/s**.

## End-to-end latency

Device timestamp until the value can be read from the database, at ${latency.rate} messages/s for ${latency.seconds} s
(${format(latency.values)} values).

| p50 | p95 | p99 | max |
| --: | --: | --: | --: |
| ${latency.p50Ms} ms | ${latency.p95Ms} ms | ${latency.p99Ms} ms | ${latency.maxMs} ms |
`;
}

interface BenchResult {
  measuredAt: string;
  machine: ReturnType<typeof machine>;
  throughput: { warmUp: ThroughputRun; runs: ThroughputRun[]; median: ThroughputRun };
  latency: Awaited<ReturnType<typeof measureLatency>>;
}

async function bench(database: Database): Promise<BenchResult> {
  const messages = numberFromEnv('BENCH_MESSAGES', 50_000);
  const throughputRun = async (name: string) => {
    const run = await measureThroughput(database, messages);
    console.log(
      `${name}: ${format(run.messagesPerSecond)} messages/s, ${format(run.valuesPerSecond)} values/s`,
    );
    return run;
  };
  const warmUp = await throughputRun('warm-up');
  const runs: ThroughputRun[] = [];
  for (let i = 1; i <= Math.round(numberFromEnv('BENCH_RUNS', 3)); i++) {
    runs.push(await throughputRun(`run ${i}`));
  }
  const bySpeed = runs.toSorted((a, b) => a.messagesPerSecond - b.messagesPerSecond);
  const latency = await measureLatency(
    database,
    numberFromEnv('BENCH_RATE', 200),
    numberFromEnv('BENCH_SECONDS', 60),
  );
  return {
    measuredAt: new Date().toISOString(),
    machine: machine(),
    throughput: { warmUp, runs, median: medianRun(bySpeed) },
    latency,
  };
}

/** With an even number of runs the slower one of the middle two. */
function medianRun(sorted: readonly ThroughputRun[]): ThroughputRun {
  return sorted[Math.ceil(sorted.length / 2) - 1]!;
}

const database = new Database();
try {
  const result = await bench(database);
  await mkdir(OUTPUT, { recursive: true });
  await writeFile(`${OUTPUT}bench.json`, `${JSON.stringify(result, undefined, 2)}\n`);
  await writeFile(`${OUTPUT}bench.md`, toMarkdown(result));
  console.log(`\n${toMarkdown(result)}`);
} finally {
  await database.close();
}

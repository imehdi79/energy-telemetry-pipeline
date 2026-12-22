import { parseArgs } from 'node:util';

export type Env = Readonly<Record<string, string | undefined>>;

interface NumberOption {
  env?: string;
  default: number;
  min: number;
  max?: number;
  integer?: boolean;
}

/** `--interval-ms` belongs to `intervalMs`. */
const flagName = (key: string) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** Reads numbers from flags, then the environment, then defaults, and refuses everything unclear. */
export function readNumbers<K extends string>(
  definitions: Record<K, NumberOption>,
  flags: Readonly<Record<string, string | undefined>>,
  env: Env,
): Record<K, number> {
  const entries = Object.entries<NumberOption>(definitions).map(([key, option]) => {
    const flag = flagName(key);
    const text = flags[flag] ?? (option.env && (env[option.env] || undefined));
    const value = text === undefined ? option.default : Number(text);
    const { min, max = Number.MAX_SAFE_INTEGER, integer = false } = option;
    const valid =
      text?.trim() !== '' && value >= min && value <= max && (!integer || Number.isInteger(value));
    if (!valid) {
      const range = option.max === undefined ? `at least ${min}` : `${min} to ${max}`;
      throw new Error(
        `--${flag} has to be ${integer ? 'a whole number' : 'a number'}, ${range}; got "${text}"`,
      );
    }
    return [key, value];
  });
  return Object.fromEntries(entries) as Record<K, number>;
}

export function readFlags(args: string[], names: readonly string[]): Record<string, string | undefined> {
  const { values } = parseArgs({
    args,
    options: Object.fromEntries(names.map((name) => [flagName(name), { type: 'string' as const }])),
  });
  return values;
}

const share = (env: string, value: number): NumberOption => ({ env, default: value, min: 0, max: 1 });

const RUN_NUMBERS = {
  intervalMs: { env: 'SIMULATOR_INTERVAL_MS', default: 5_000, min: 10, integer: true },
  rate: { env: 'SIMULATOR_RATE', default: 1, min: 0.01, max: 1_000 },
  sites: { env: 'SIMULATOR_SITES', default: 5, min: 1, max: 10_000, integer: true },
  devices: { env: 'SIMULATOR_DEVICES', default: 11, min: 1, max: 1_000, integer: true },
  duplicates: share('SIMULATOR_DUPLICATES', 0.02),
  late: share('SIMULATOR_LATE', 0.01),
  malformed: share('SIMULATOR_MALFORMED', 0.005),
  anomalies: { env: 'SIMULATOR_ANOMALIES', default: 12, min: 0 },
  seed: { env: 'SIMULATOR_SEED', default: 1, min: 0, integer: true },
  duration: { env: 'SIMULATOR_DURATION', default: 0, min: 0 },
  httpPort: { env: 'HTTP_PORT', default: 4004, min: 0, max: 65_535, integer: true },
} as const satisfies Record<string, NumberOption>;

export type RunOptions = Record<keyof typeof RUN_NUMBERS, number>;

export function readRunOptions(args: string[], env: Env): RunOptions {
  const options = readNumbers(RUN_NUMBERS, readFlags(args, Object.keys(RUN_NUMBERS)), env);
  if (options.duplicates + options.late + options.malformed > 1) {
    throw new Error('--duplicates, --late and --malformed add up to more than 1');
  }
  return options;
}

const BURST_NUMBERS = {
  messages: { default: 10_000, min: 1, integer: true },
  rate: { default: 0, min: 0 },
  duplicates: { default: 0.02, min: 0, max: 1 },
  malformed: { default: 0.005, min: 0, max: 1 },
  sites: { default: 10, min: 1, max: 10_000, integer: true },
  devices: { default: 11, min: 1, max: 1_000, integer: true },
  seed: { default: 1, min: 0, integer: true },
  spreadMinutes: { default: 60, min: 1, max: 6 * 24 * 60 },
} as const satisfies Record<string, NumberOption>;

export type BurstCliOptions = Record<keyof typeof BURST_NUMBERS, number> & {
  manifest: string | undefined;
  runId: string | undefined;
};

export function readBurstOptions(args: string[], env: Env): BurstCliOptions {
  const flags = readFlags(args, [...Object.keys(BURST_NUMBERS), 'manifest', 'runId']);
  const runId = flags['run-id'];
  if (runId !== undefined && !/^[A-Za-z0-9_-]{1,24}$/.test(runId)) {
    throw new Error('--run-id may have up to 24 letters, digits, "-" and "_"');
  }
  return { ...readNumbers(BURST_NUMBERS, flags, env), manifest: flags.manifest, runId };
}

export function readMqttSettings(env: Env) {
  return {
    url: env.MQTT_URL || 'mqtt://localhost:1883',
    username: env.MQTT_USERNAME || undefined,
    password: env.MQTT_PASSWORD || undefined,
  };
}

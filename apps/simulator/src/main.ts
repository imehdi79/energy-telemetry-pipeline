import { pino } from 'pino';
import type { Logger } from 'pino';
import { burstCommand } from './burst/command.js';
import type { Env } from './options.js';
import { runCommand } from './run/command.js';

type Command = (args: string[], env: Env, log: Logger, signal: AbortSignal) => Promise<void>;

const COMMANDS: Record<string, Command> = { run: runCommand, burst: burstCommand };

const log = pino({ level: process.env.LOG_LEVEL || 'info', base: { service: 'simulator' } });
const stop = new AbortController();
const [name = 'run', ...args] = process.argv.slice(2);
const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  // Once: the second signal ends the process even if the broker does not answer any more.
  process.once(signal, () => stop.abort());
}

if (command) {
  try {
    await command(args, process.env, log, stop.signal);
  } catch (error) {
    // Told to stop while still connecting: nothing went wrong.
    if (!stop.signal.aborted) {
      log.fatal({ err: error }, `${name} failed`);
      process.exitCode = 1;
    }
  }
} else {
  log.fatal(`unknown command "${name}", expected one of: ${Object.keys(COMMANDS).join(', ')}`);
  process.exitCode = 2;
}

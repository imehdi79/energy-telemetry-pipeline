import 'reflect-metadata';
import { COMMANDS, usage } from './cli/commands.js';
import { UsageError } from './cli/usage-error.js';
import { ConfigError } from './common/config.js';

const EXIT_USAGE = 2;

async function main([name, ...args]: readonly string[]): Promise<void> {
  const command = name !== undefined && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) throw new UsageError(usage());
  await command.run(args, process.env);
}

try {
  await main(process.argv.slice(2));
  process.exit(0);
} catch (error) {
  const isUserError = error instanceof UsageError || error instanceof ConfigError;
  console.error(isUserError ? error.message : error);
  process.exit(isUserError ? EXIT_USAGE : 1);
}

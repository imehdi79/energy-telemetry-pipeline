import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPOSITORY = fileURLToPath(new URL('../../../../', import.meta.url));

/** Runs a command in the repository root. `SERVICE` is set for it. */
export async function shell(command: string, service: string): Promise<void> {
  const child = spawn('sh', ['-c', command], {
    cwd: REPOSITORY,
    env: { ...process.env, SERVICE: service },
    // Not piped: a started background process would keep the pipe open and this call waiting.
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject).once('exit', resolve);
  });
  if (code !== 0) throw new Error(`"${command}" for ${service} ended with ${code}`);
}

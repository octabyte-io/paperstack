import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// The production build's standalone server (`pnpm build` writes it).
const serverFile = path.join(import.meta.dirname, '../../.next/standalone/apps/web/server.js');

/** A local port nothing listens on right now. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

function spawnWeb(env: Record<string, string>): ChildProcess {
  const inherited = { ...process.env };
  delete inherited.API_INTERNAL_URL;
  delete inherited.PORT;
  return spawn(process.execPath, [serverFile], {
    env: { ...inherited, HOSTNAME: '127.0.0.1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** A running web server started for a test. */
export interface RunningWeb {
  url: string;
  /** Everything the server has printed so far (its log lines among it). */
  output: () => string;
  stop: () => Promise<void>;
}

/** Starts the built web app with the given settings and waits until it answers HTTP. */
export async function startWeb(settings: Record<string, string>): Promise<RunningWeb> {
  const port = await freePort();
  const child = spawnWeb({ ...settings, PORT: String(port) });
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const url = `http://127.0.0.1:${String(port)}`;

  for (let attempt = 0; attempt < 200; attempt++) {
    if (child.exitCode !== null) throw new Error(`web exited during start:\n${output}`);
    const answered = await fetch(`${url}/status`, { redirect: 'manual' }).then(
      () => true,
      () => false,
    );
    if (answered) {
      return {
        url,
        output: () => output,
        stop: async () => {
          child.kill();
          if (child.exitCode === null) await once(child, 'exit');
        },
      };
    }
    await delay(100);
  }
  child.kill();
  throw new Error(`web did not answer in time:\n${output}`);
}

/** Starts the built web app, expecting it to refuse to boot; returns its exit code and error output. */
export async function bootUntilExit(
  settings: Record<string, string>,
): Promise<{ exitCode: number | null; stderr: string }> {
  const child = spawnWeb({ PORT: String(await freePort()), ...settings });
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const timeout = setTimeout(() => child.kill(), 15_000);
  const [exitCode] = (await once(child, 'exit')) as [number | null];
  clearTimeout(timeout);
  return { exitCode, stderr };
}

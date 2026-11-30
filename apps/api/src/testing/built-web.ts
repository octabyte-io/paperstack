import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

// The web app as it is built (Turborepo builds it before the api tests): its standalone server,
// started as a child process in front of a test api, for tests that follow a request through both.
const serverFile = fileURLToPath(
  new URL('../../../web/.next/standalone/apps/web/server.js', import.meta.url),
);

/** The built web server, forwarding `/api` to a test api. */
export interface BuiltWeb {
  url: string;
  /** The JSON log lines it has written so far, oldest first. */
  lines: () => Record<string, unknown>[];
  stop: () => Promise<void>;
}

/** Asks the system for a port nobody listens on now. */
async function unusedPort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  if (address === null || typeof address === 'string') throw new Error('No port to listen on');
  return address.port;
}

/** Starts the built web app in front of the api at `apiUrl`, logging every page at `info`. */
export async function startBuiltWeb(apiUrl: string): Promise<BuiltWeb> {
  const port = await unusedPort();
  const child = spawn(process.execPath, [serverFile], {
    env: {
      ...process.env,
      API_INTERNAL_URL: apiUrl,
      HOSTNAME: '127.0.0.1',
      PORT: String(port),
      LOG_LEVEL: 'info',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let printed = '';
  const keep = (chunk: Buffer) => (printed += chunk.toString());
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  const url = `http://127.0.0.1:${String(port)}`;
  await vi.waitFor(
    async () => {
      if (child.exitCode !== null) throw new Error(`Web stopped while starting:\n${printed}`);
      await fetch(`${url}/status`, { redirect: 'manual' });
    },
    { timeout: 30_000, interval: 100 },
  );
  return {
    url,
    lines: () =>
      printed
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    async stop() {
      child.kill();
      if (child.exitCode === null) await once(child, 'exit');
    },
  };
}

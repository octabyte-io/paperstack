// The `npm run dev` processes and the Docker project of `pnpm scaffold-check`'s dev half
// (scripts/scaffold-check-dev.ts): starting and stopping them as a terminal would, and taking away
// everything they left, pass or fail.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { DevOutput } from './scaffold-check-dev-output.ts';

/** Where the dev check runs: the scaffolded project, the environment npm runs in, and the plugin. */
export interface DevCheckPlace {
  project: string;
  env: NodeJS.ProcessEnv;
  pluginName: string;
  /** The PaperStack version whose images run: the packed packages'. */
  version: string;
  say: (line: string) => void;
}

/** A running `npm run dev` and what it printed. */
export interface DevRun {
  child: ChildProcess;
  output: DevOutput;
  closed: Promise<void>;
}

/** The Compose project `paperstack dev` runs the plugin's stack as, and its containers and volumes. */
export function devProject(pluginName: string) {
  const name = `paperstack-dev-${pluginName}`;
  const listed = (kind: 'ps' | 'volume') => {
    const args =
      kind === 'ps'
        ? ['ps', '--all', '--quiet', '--filter', `label=com.docker.compose.project=${name}`]
        : ['volume', 'ls', '--quiet', '--filter', `label=com.docker.compose.project=${name}`];
    const listing = spawnSync('docker', args, { encoding: 'utf8' });
    if (listing.status !== 0) throw new Error(`docker ${args.join(' ')} failed: ${listing.stderr}`);
    return listing.stdout.split('\n').filter((line) => line.trim() !== '');
  };
  return {
    name,
    containers: () => listed('ps'),
    volumes: () => listed('volume'),
  };
}

/** The dev check's own state, so `cleanUpDev` can always take away what it started. */
const dev: { run: DevRun | undefined; place: DevCheckPlace | undefined } = {
  run: undefined,
  place: undefined,
};

/** Marks `place` as the one whose dev project `cleanUpDev` takes away. */
export function useDevPlace(place: DevCheckPlace): void {
  dev.place = place;
}

/**
 * Stops any `npm run dev` still running and removes the dev project's containers and volumes.
 * Synchronous, so it also runs on Ctrl+C.
 */
export function cleanUpDev(): void {
  const { run, place } = dev;
  if (run !== undefined && run.child.exitCode === null && run.child.pid !== undefined) {
    try {
      process.kill(-run.child.pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
  dev.run = undefined;
  if (place === undefined) return;
  dev.place = undefined;
  const project = devProject(place.pluginName);
  const composeFile = join(place.project, '.paperstack', 'compose.yaml');
  const file = existsSync(composeFile) ? ['--file', composeFile] : [];
  spawnSync(
    'docker',
    ['compose', ...file, '--project-name', project.name, 'down', '--volumes', '--remove-orphans'],
    { stdio: 'ignore' },
  );
  const left = project.volumes();
  if (left.length > 0)
    spawnSync('docker', ['volume', 'rm', '--force', ...left], { stdio: 'ignore' });
}

/** Starts `npm run dev` with `flags` in its own process group, as a terminal would. */
export function startDev(place: DevCheckPlace, flags: string[]): DevRun {
  const child = spawn('npm', ['run', 'dev', '--', ...flags], {
    cwd: place.project,
    env: place.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = new DevOutput();
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk: string) => {
      output.add(chunk);
    });
  }
  // Closed once every process of the group has let go of the output, not only npm.
  const closed = new Promise<void>((resolve) => {
    child.on('close', (code: number | null) => {
      output.ended(code);
      resolve();
    });
  });
  const run = { child, output, closed };
  dev.run = run;
  return run;
}

/**
 * Presses Ctrl+C on `run` (the whole process group gets it, as from a terminal) and waits up to
 * `ms` for it to end.
 */
export async function pressCtrlC(run: DevRun, ms: number): Promise<void> {
  if (run.child.pid === undefined) throw new Error('npm run dev has no process');
  const from = run.output.mark();
  process.kill(-run.child.pid, 'SIGINT');
  await run.output.waitFor('Stopping…', { what: 'Ctrl+C', ms, from });
  const ended = await Promise.race([
    run.closed.then(() => true),
    new Promise<boolean>((resolve) =>
      setTimeout(() => {
        resolve(false);
      }, ms),
    ),
  ]);
  if (!ended) throw new Error(`npm run dev still runs ${String(ms / 1000)} s after Ctrl+C`);
  dev.run = undefined;
}

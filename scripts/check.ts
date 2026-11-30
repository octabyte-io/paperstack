// `pnpm check`: every check of the repo (format, lint, typecheck, tests and the repo-wide checks) as one turbo
// run. On Linux it runs straight on this computer. On macOS it runs the same checks inside a Linux container
// (ADR 0157), because several tests need Linux itself: plugins and file jobs run under `ulimit -d`, which
// macOS refuses, and the tests expect Linux's file errors and its Tesseract. `pnpm check --in-container`
// takes the container path on any computer.
//
// The container (scripts/check.Dockerfile) gets a clean copy of the working tree: tracked and new files, never
// ignored ones such as node_modules, which holds macOS builds of native packages. It installs from the
// lockfile and runs the checks one task at a time with at most 2 Vitest workers each, as Docker Desktop's
// default 8 GB runs out with turbo's 10 tasks at once and a Vitest worker per CPU. The tests start their
// Postgres, Valkey and the rest on this computer's Docker, through its socket; their temporary folders are a
// folder of this computer's, mounted at the same path, so a test that mounts one into a container of its own
// (oasdiff in the breaking-changes check) names a folder that Docker finds. The pnpm store and turbo's cache
// stay in Docker volumes, so later runs install and check only what changed.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The turbo tasks `pnpm check` runs. */
export const checkTasks = [
  'format:check',
  'lint',
  'typecheck',
  'test',
  'package:check',
  'jscpd',
  'knip',
  'links',
  'api:types:check',
  'api-reports:check',
  'breaking-changes:check',
  'license:check',
];

const rootDir = fileURLToPath(new URL('..', import.meta.url));

/** The image the checks run in on macOS, built from scripts/check.Dockerfile. */
const checkImage = 'paperstack-check';

/** Whether `pnpm check` runs its checks in a Linux container: on macOS, or when asked with `--in-container`. */
export function runsInContainer(platform: NodeJS.Platform, args: readonly string[]): boolean {
  return platform === 'darwin' || args.includes('--in-container');
}

/** The turbo command line of the checks; in the container one task at a time. */
export function turboArgs(inContainer: boolean): string[] {
  return ['turbo', 'run', ...checkTasks, '--continue', ...(inContainer ? ['--concurrency=1'] : [])];
}

/**
 * The shell command that copies the working tree at `from` to the new folder `to`: its tracked and new files
 * and the git folder, never ignored ones (node_modules, build output), and no tracked file deleted meanwhile.
 */
export function copyCommand(from: string, to: string): string {
  return [
    `mkdir ${to}`,
    `cd ${from}`,
    `{ git ls-files -z --cached --others --exclude-standard; printf '.git\\0'; } | tar -c --null -T - --ignore-failed-read 2>/dev/null | tar -x -C ${to}`,
  ].join(' && ');
}

/**
 * What the container runs: the working tree, mounted read-only at /src, copied to /work, then the install and
 * the checks. It empties its temporary folder at the end, as its files belong to the container's root user.
 */
export function containerScript(): string {
  return [
    'set -e',
    copyCommand('/src', '/work'),
    'cd /work',
    'pnpm install --frozen-lockfile --reporter=append-only',
    'trap \'rm -rf "$TMPDIR"/*\' EXIT',
    `pnpm ${turboArgs(true).join(' ')}`,
  ].join('\n');
}

/**
 * The `docker run` arguments of the container path for the repo at `repo`, with `temporary` (a folder of this
 * computer's) as the container's temporary folder at the same path.
 */
export function dockerRunArgs(repo: string, temporary: string): string[] {
  return [
    'run',
    '--rm',
    '--init',
    '--volume',
    `${repo}:/src:ro`,
    '--volume',
    '/var/run/docker.sock:/var/run/docker.sock',
    '--volume',
    'paperstack-check-pnpm-store:/pnpm-store',
    '--volume',
    'paperstack-check-turbo-cache:/turbo-cache',
    '--volume',
    `${temporary}:${temporary}`,
    '--env',
    `TMPDIR=${temporary}`,
    '--env',
    'VITEST_MAX_WORKERS=2',
    checkImage,
    'sh',
    '-c',
    containerScript(),
  ];
}

/** Runs `command` with this process's terminal, and answers its exit code. */
function run(command: string, args: readonly string[]): number {
  const result = spawnSync(command, args, { cwd: rootDir, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function check(): number {
  if (!runsInContainer(process.platform, process.argv.slice(2)))
    return run('pnpm', turboArgs(false));
  console.log('Running the checks in a Linux container (scripts/check.Dockerfile)');
  const built = run('docker', [
    'build',
    '--tag',
    checkImage,
    '--file',
    'scripts/check.Dockerfile',
    'scripts',
  ]);
  if (built !== 0) return built;
  // The real path: on macOS the temporary folder is reached through a link (/var to /private/var).
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'paperstack-check-')));
  try {
    return run('docker', dockerRunArgs(rootDir, temporary));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (import.meta.main) process.exitCode = check();

// `pnpm check`: every check of the repo (format, lint, typecheck, tests and the repo-wide checks) as one turbo
// run. On Linux it runs straight on this computer. On macOS it runs the same checks inside a Linux container
// (ADR 0157), because several tests need Linux itself: plugins and file jobs run under `ulimit -d`, which
// macOS refuses, and the tests expect Linux's file errors and its Tesseract. `pnpm check --in-container`
// takes the container path on any computer.
//
// The container (scripts/check.Dockerfile) gets a clean copy of the working tree: tracked and new files, never
// ignored ones such as node_modules, which holds macOS builds of native packages. It installs from the
// lockfile and runs as many tasks at once as Docker's memory allows (one per 4 GiB, at most one per 2 of its
// CPUs: `containerConcurrency`) with at most 2 Vitest workers each, as Docker Desktop's default 8 GB runs out
// with turbo's 10 tasks at once and a Vitest worker per CPU. The tests start their
// Postgres, Valkey and the rest on this computer's Docker, through its socket; their temporary folders are a
// folder of this computer's, mounted at the same path, so a test that mounts one into a container of its own
// (oasdiff in the breaking-changes check) names a folder that Docker finds. The pnpm store and turbo's cache
// stay in Docker volumes, so later runs install and check only what changed.
//
// `pnpm check --part <part> [--shard <i>/<n>]` runs one part of the checks (`checkParts`): the release workflow
// runs every part side by side on runners of its own, and the four slowest test suites split into Vitest
// shards. Together the parts are exactly the whole check. A part runs straight on this computer, never in the container.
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

/** The packages whose tests are slow enough to run as a part of their own, by part name. */
export const slowTestParts = {
  'api-tests': '@paperstack/api',
  'web-tests': '@paperstack/web',
  'ai-tests': '@paperstack/plugin-ai',
  'ocr-tests': '@paperstack/plugin-ocr',
} as const;

/**
 * The parts of `pnpm check`, as the turbo arguments after `turbo run`: every task that isn't a test, the tests of
 * every package but the slow ones, and the tests of each slow package.
 */
export const checkParts: {
  readonly static: readonly string[];
  readonly tests: readonly string[];
  readonly [part: string]: readonly string[] | undefined;
} = {
  static: checkTasks.filter((task) => task !== 'test'),
  tests: ['test', ...Object.values(slowTestParts).map((name) => `--filter=!${name}`)],
  ...Object.fromEntries(
    Object.entries(slowTestParts).map(([part, name]) => [part, ['test', `--filter=${name}`]]),
  ),
};

/** Vitest's `--shard` value: `<i>/<n>`, with 1 ≤ i ≤ n. */
const shardPattern = /^([1-9]\d*)\/([1-9]\d*)$/;

/**
 * The turbo command line of one part of the checks, its tests cut to Vitest shard `shard` (`<i>/<n>`) when
 * given; throws on an unknown part, a bad shard, or a shard of a part that runs more than one package's tests.
 */
export function partTurboArgs(part: string, shard?: string): string[] {
  const tasks = checkParts[part];
  if (tasks === undefined)
    throw new Error(`No check part "${part}": use one of ${Object.keys(checkParts).join(', ')}`);
  if (shard === undefined) return ['turbo', 'run', ...tasks, '--continue'];
  const match = shardPattern.exec(shard);
  if (match === null || Number(match[1]) > Number(match[2]))
    throw new Error(`Bad shard "${shard}": write it as <i>/<n>, for example 1/4`);
  if (!(part in slowTestParts))
    throw new Error(`Only ${Object.keys(slowTestParts).join(', ')} split into shards`);
  return ['turbo', 'run', ...tasks, '--continue', '--', `--shard=${shard}`];
}

/** The value given after `flag` in `args`, if any. */
function optionValue(args: readonly string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
}

const rootDir = fileURLToPath(new URL('..', import.meta.url));

/** The image the checks run in on macOS, built from scripts/check.Dockerfile. */
const checkImage = 'paperstack-check';

/** Whether `pnpm check` runs its checks in a Linux container: on macOS, or when asked with `--in-container`. */
export function runsInContainer(platform: NodeJS.Platform, args: readonly string[]): boolean {
  return platform === 'darwin' || args.includes('--in-container');
}

/** Memory each task the container runs at once may take: a test run's 2 Vitest workers, or a build. */
const memoryPerTask = 4 * 1024 ** 3;

/**
 * How many turbo tasks the container runs at once, for a Docker with `memoryBytes` of memory and `cpus` CPUs:
 * one per 4 GiB, at most one per 2 CPUs (each task runs 2 Vitest workers), and at least one.
 */
export function containerConcurrency(memoryBytes: number, cpus: number): number {
  return Math.max(1, Math.min(Math.floor(memoryBytes / memoryPerTask), Math.floor(cpus / 2)));
}

/** The turbo command line of the checks; in the container `concurrency` tasks at a time. */
export function turboArgs(concurrency?: number): string[] {
  return [
    'turbo',
    'run',
    ...checkTasks,
    '--continue',
    ...(concurrency === undefined ? [] : [`--concurrency=${String(concurrency)}`]),
  ];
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
export function containerScript(concurrency: number): string {
  return [
    'set -e',
    copyCommand('/src', '/work'),
    'cd /work',
    'pnpm install --frozen-lockfile --reporter=append-only',
    'trap \'rm -rf "$TMPDIR"/*\' EXIT',
    `pnpm ${turboArgs(concurrency).join(' ')}`,
  ].join('\n');
}

/**
 * The `docker run` arguments of the container path for the repo at `repo`, with `temporary` (a folder of this
 * computer's) as the container's temporary folder at the same path, running `concurrency` tasks at once.
 */
export function dockerRunArgs(repo: string, temporary: string, concurrency: number): string[] {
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
    containerScript(concurrency),
  ];
}

/** Runs `command` with this process's terminal, and answers its exit code. */
function run(command: string, args: readonly string[]): number {
  const result = spawnSync(command, args, { cwd: rootDir, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function check(): number {
  const args = process.argv.slice(2);
  const part = optionValue(args, '--part');
  if (part !== undefined) return run('pnpm', partTurboArgs(part, optionValue(args, '--shard')));
  if (!runsInContainer(process.platform, args)) return run('pnpm', turboArgs());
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
  const docker = spawnSync('docker', ['info', '--format', '{{.MemTotal}} {{.NCPU}}'], {
    encoding: 'utf8',
  });
  const [memory = 0, cpus = 0] = docker.stdout.trim().split(' ').map(Number);
  const concurrency = containerConcurrency(memory, cpus);
  console.log(
    `Running ${String(concurrency)} checks at once (Docker has ${String(cpus)} CPUs and ${(memory / 1024 ** 3).toFixed(1)} GiB)`,
  );
  // The real path: on macOS the temporary folder is reached through a link (/var to /private/var).
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'paperstack-check-')));
  try {
    return run('docker', dockerRunArgs(rootDir, temporary, concurrency));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (import.meta.main) process.exitCode = check();

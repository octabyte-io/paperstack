// `docker compose` on the smoke project for `pnpm smoke` (scripts/smoke.ts).
// Never spawnSync: while compose runs, web closes the smoke script's idle keep-alive connections, and a
// blocked event loop would not notice, so the next fetch would go out on a closed connection and fail
// with "other side closed".
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { webPort } from './smoke-http.ts';

const project = 'paperstack-smoke';
/** How long `compose up --wait` waits for the services to be healthy. */
export const waitSeconds = 120;
/** Where the api keeps files on disk, inside its container. */
export const storageFolder = '/var/lib/paperstack/files';
export const rootDir = fileURLToPath(new URL('..', import.meta.url));

/**
 * The settings a self-hoster sets in `.env`, passed to compose: the secrets key (a fixed one, as a fresh
 * install must have one), metrics on port 9464 behind a token, error reports to the fake Sentry-format receiver, the S3 ones from the S3 pass on (pointing at the smoke Garage with its fixed
 * keys and bucket, garage.env), and the email ones from the email pass on (pointing at the smoke Mailpit).
 */
export const envSettings: Record<string, string> = {
  SECRETS_KEY: '3c9a5e1f7b2d4a6c8e0f1b3d5a7c9e2f4b6d8a0c1e3f5b7d9a2c4e6f8b0d1a3c',
  METRICS_PORT: '9464',
  METRICS_TOKEN: 'smoke-metrics-token-5b1e',
  SENTRY_DSN: 'http://smoke-public-key@fake-sentry:8080/1',
};

/** How a command ended: its exit code and what it printed (empty where not piped). */
interface SpawnResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** How a `docker compose` run ended. */
export type ComposeResult = SpawnResult;

/** Where a spawned command's stdin comes from and where its output goes. */
interface SpawnStdio {
  stdin?: 'inherit' | 'ignore';
  stdout: 'inherit' | 'pipe';
  stderr: 'inherit' | 'pipe';
  /** Text written to the command's standard input (in place of `stdin`), which then ends. */
  input?: string;
}

/**
 * Runs `command` without blocking the event loop (see above) and returns how it ended, whether or not
 * it failed, with what it printed on each piped stream.
 */
function spawnCollected(
  command: string,
  args: string[],
  {
    cwd,
    env,
    stdin = 'inherit',
    stdout,
    stderr,
    input,
  }: { cwd: string; env: NodeJS.ProcessEnv } & SpawnStdio,
): Promise<SpawnResult> {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: [input === undefined ? stdin : 'pipe', stdout, stderr],
  });
  child.stdin?.end(input);
  const output = { stdout: '', stderr: '' };
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => (output.stdout += chunk));
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => (output.stderr += chunk));
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (status: number | null) => {
      resolve({ status, ...output });
    });
  });
}

/**
 * Runs `command` in `cwd` with the environment `env` (all of it: nothing is added) and returns what it
 * printed; throws with all its output when it fails.
 */
export async function runChecked(
  command: string,
  args: string[],
  { cwd, env = process.env }: { cwd: string; env?: NodeJS.ProcessEnv },
): Promise<string> {
  const { status, stdout, stderr } = await spawnCollected(command, args, {
    cwd,
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited with ${String(status)}:\n${stdout}${stderr}`,
    );
  }
  return stdout;
}

/**
 * Runs the release check `check` as a script: says "passed", or prints why it failed and exits
 * with 1; `cleanUp` runs every time, on Ctrl+C too.
 */
export async function runReleaseCheck(
  check: () => Promise<void>,
  cleanUp: () => void | Promise<void>,
  say: (line: string) => void,
): Promise<void> {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void Promise.resolve(cleanUp()).finally(() => process.exit(130));
    });
  }
  try {
    await check();
    say('passed');
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await cleanUp();
  }
}

/** Runs `docker compose` on the smoke project, printing to the terminal; throws when it fails. */
export async function compose(...args: string[]): Promise<void> {
  await runCompose(args, 'inherit');
}

/** Runs `docker compose` on the smoke project and returns what it printed; throws when it fails. */
export async function composeOutput(...args: string[]): Promise<string> {
  return (await runCompose(args, 'pipe')).stdout;
}

async function runCompose(args: string[], stdout: 'inherit' | 'pipe'): Promise<ComposeResult> {
  return composeChecked(args, composeResult(args, { stdout, stderr: 'inherit' }));
}

/** The `docker compose` run `ran` of `args`, once it ended; throws when it failed. */
async function composeChecked(args: string[], ran: Promise<ComposeResult>): Promise<ComposeResult> {
  const result = await ran;
  if (result.status !== 0) {
    throw new Error(`docker compose ${args.join(' ')} exited with ${String(result.status)}`);
  }
  return result;
}

/**
 * Runs `docker compose` on project `name` as `composeOn` does, printing its errors to the terminal and
 * its output too unless `stdout` is piped, and returns what it printed; throws when it fails.
 */
export async function composeOnChecked(
  name: string,
  files: readonly string[],
  env: Record<string, string>,
  args: string[],
  stdout: 'inherit' | 'pipe',
): Promise<string> {
  const ran = composeOn(name, files, env, args, { stdout, stderr: 'inherit' });
  return (await composeChecked(args, ran)).stdout;
}

/** How a `docker compose` run's output is taken, and what it is given on standard input. */
export type ComposeStdio = Omit<SpawnStdio, 'stdin'>;

/**
 * Runs `docker compose` on project `name` from the compose `files` (each a path in the repo), with
 * `env` added to this script's own settings, and returns how it ended, whether or not it failed.
 */
export function composeOn(
  name: string,
  files: readonly string[],
  env: Record<string, string>,
  args: string[],
  stdio: ComposeStdio,
): Promise<ComposeResult> {
  const fileArgs = files.flatMap((file) => ['--file', file]);
  return spawnCollected('docker', ['compose', '--project-name', name, ...fileArgs, ...args], {
    cwd: rootDir,
    env: { ...process.env, ...env },
    ...stdio,
  });
}

/** Runs `docker compose` on the smoke project and returns how it ended, whether or not it failed. */
export function composeResult(args: string[], stdio: ComposeStdio): Promise<ComposeResult> {
  // compose.smoke.yaml is always loaded so clean-up can remove its Garage and Mailpit, which only the `s3`
  // and `email` profiles start.
  const files = ['compose.yaml', 'compose.smoke.yaml'];
  return composeOn(project, files, { WEB_PORT: webPort, ...envSettings }, args, stdio);
}

/** Every compose profile the smoke stack can turn on. */
export const allProfiles = ['--profile', 's3', '--profile', 'email'];

let cleanedUp = false;

/** What else goes with the smoke stack, such as a second project a pass started, before it. */
const alsoRemoved: (() => Promise<void>)[] = [];

/** Has `remove` run when the smoke stack is removed (at the end, or on Ctrl+C), before it goes. */
export function removedWithSmokeStack(remove: () => Promise<void>): void {
  alsoRemoved.push(remove);
}

/** Removes the smoke stack (containers, network, volumes), once, and what goes with it first. */
export async function cleanUp(): Promise<void> {
  if (cleanedUp) return;
  cleanedUp = true;
  for (const remove of alsoRemoved) await remove();
  console.log('\nRemoving the smoke stack (containers, network, volume)');
  try {
    // With every profile on, so the Garage, its volume and the Mailpit go too, whether or not their pass ran.
    await compose(...allProfiles, 'down', '--volumes', '--remove-orphans');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

/** Runs a shell command in the api container and returns what it printed, trimmed. */
export async function inApi(command: string): Promise<string> {
  return (await composeOutput('exec', '-T', 'api', 'sh', '-c', command)).trim();
}

/** How many objects the smoke Garage holds in `bucket`, as its own tool counts them. */
export async function objectsInBucket(bucket: string): Promise<number> {
  const info = await composeOutput(
    '--profile',
    's3',
    'exec',
    '-T',
    'garage',
    '/garage',
    'bucket',
    'info',
    bucket,
  );
  return Number(/^Objects:\s+(\d+)$/m.exec(info)?.[1]);
}

/** Every setup code the api has logged so far, oldest first (the log survives api restarts). */
export async function setupCodesInApiLog(): Promise<string[]> {
  return setupCodesIn(await composeOutput('logs', '--no-color', 'api'));
}

/** Every setup code in the api log `log` (`docker compose logs api`), oldest first. */
export function setupCodesIn(log: string): string[] {
  // Strip colour codes so they can't split the line.
  // eslint-disable-next-line no-control-regex
  const plain = log.replace(/\x1b\[[0-9;]*m/g, '');
  return [...plain.matchAll(/Setup code: ([A-Z0-9]{4}-[A-Z0-9]{4})\b/g)].map(
    ([, code = '']) => code,
  );
}

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

/** How long the copy waits for a table's lock before failing: a migration mid-copy fails it fast. */
const lockWaitMs = 10_000;

/** What to say when PostgreSQL's client tool `tool` isn't on the command's `PATH`. */
const toolMissing = (tool: string) =>
  `${tool} wasn't found: the PostgreSQL 18 client tools must be installed beside the api.`;

/** Thrown when `pg_dump` can't make the database copy; its message says why. */
class DatabaseCopyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseCopyError';
  }
}

/**
 * Makes the backup's database copy into `file` (new, mode 0600) with the PostgreSQL client's
 * `pg_dump` (ADR 0135): custom format squeezed with zstd, every schema (each plugin's included),
 * at the moment of the exported snapshot `snapshot`, which its caller's transaction keeps open.
 * The password goes to `pg_dump` in its environment, never on its command line. `path` is where to
 * find `pg_dump` (the command's own `PATH`). `onBytes` is told each chunk's size as it is written;
 * `stop` ends `pg_dump` at once, failing the copy with an `AbortError`.
 */
export async function copyDatabase(
  databaseUrl: string,
  snapshot: string,
  file: string,
  path: string | undefined,
  { onBytes, stop }: { onBytes?: (bytes: number) => void; stop?: AbortSignal } = {},
): Promise<void> {
  const url = new URL(databaseUrl);
  const password = decodeURIComponent(url.password);
  url.password = '';
  const child = spawn(
    'pg_dump',
    [
      '--format=custom',
      '--compress=zstd',
      `--snapshot=${snapshot}`,
      `--lock-wait-timeout=${String(lockWaitMs)}`,
      '--no-password',
      `--dbname=${url.toString()}`,
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: stop,
      env: { ...(path !== undefined && { PATH: path }), PGPASSWORD: password },
    },
  );
  if (onBytes !== undefined)
    child.stdout.on('data', (chunk: Buffer) => {
      onBytes(chunk.length);
    });
  const problems: Buffer[] = [];
  child.stderr.on('data', (chunk: Buffer) => problems.push(chunk));
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  try {
    await pipeline(child.stdout, createWriteStream(file, { flags: 'wx', mode: 0o600 }));
    const code = await ended;
    if (code !== 0) {
      const said = Buffer.concat(problems).toString().trim();
      throw new DatabaseCopyError(`pg_dump failed: ${said || `it exited with ${String(code)}`}`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && error instanceof Error) {
      throw new DatabaseCopyError(toolMissing('pg_dump'));
    }
    throw error;
  }
}

/** Thrown when `pg_restore` can't load a database copy; its message says why. */
export class DatabaseLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseLoadError';
  }
}

/**
 * The one problem loading a database copy may meet (ADR 0147): a plugin's database login that
 * doesn't exist on this server yet. The api's start-up repair makes it again.
 */
const missingLogin = /role "[^"]+" does not exist/;

/**
 * Loads the database copy in `file` into the empty database `databaseUrl` with the PostgreSQL
 * client's `pg_restore`, never cleaning anything first. Owners and rights naming a plugin login
 * this server doesn't have are let go; any other problem fails the load. The copy goes in on
 * standard input and the password in the environment, never on the command line. `stop` ends
 * `pg_restore` at once, failing the load with an `AbortError`.
 */
export async function loadDatabaseCopy(
  databaseUrl: string,
  file: string,
  path: string | undefined,
  stop?: AbortSignal,
): Promise<void> {
  const url = new URL(databaseUrl);
  const password = decodeURIComponent(url.password);
  url.password = '';
  const child = spawn('pg_restore', ['--no-password', `--dbname=${url.toString()}`], {
    stdio: ['pipe', 'ignore', 'pipe'],
    signal: stop,
    env: { ...(path !== undefined && { PATH: path }), PGPASSWORD: password },
  });
  const problems: Buffer[] = [];
  child.stderr.on('data', (chunk: Buffer) => problems.push(chunk));
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once('error', (error: NodeJS.ErrnoException) => {
      reject(error.code === 'ENOENT' ? new DatabaseCopyError(toolMissing('pg_restore')) : error);
    });
    child.once('close', resolve);
  });
  // `pg_restore` stopping early is told by its exit, not by the write failing.
  child.stdin.on('error', () => undefined);
  await Promise.all([
    pipeline(createReadStream(file), child.stdin).catch(() => undefined),
    ended.catch(() => undefined),
  ]);
  const code = await ended;
  if (code === 0) return;
  const said = Buffer.concat(problems).toString().split('\n');
  const errors = said.filter((line) => line.startsWith('pg_restore: error:'));
  const wrong = errors.find((line) => !missingLogin.test(line));
  if (errors.length > 0 && wrong === undefined) return;
  throw new DatabaseLoadError(wrong ?? (said.join(' ').trim() || `it exited with ${String(code)}`));
}

/** Opens a database copy as its bytes come in, telling whether it opens. */
export interface DatabaseCopyOpener {
  /** Gives the next bytes of the copy. */
  feed: (chunk: Buffer) => Promise<void>;
  /** Once every byte is given: nothing when the copy opens, otherwise why it doesn't. */
  opened: () => Promise<string | undefined>;
}

/**
 * Opens a database copy with the PostgreSQL client's `pg_restore --list` (ADR 0146), its bytes
 * piped in as they are read, so nothing is written anywhere. `path` is where to find `pg_restore`
 * (the command's own `PATH`). `pg_restore` may stop reading once it has the copy's table of
 * contents; the bytes after that are let go.
 */
export function openDatabaseCopy(path: string | undefined): DatabaseCopyOpener {
  const child = spawn('pg_restore', ['--list'], {
    stdio: ['pipe', 'ignore', 'pipe'],
    env: { ...(path !== undefined && { PATH: path }) },
  });
  const problems: Buffer[] = [];
  child.stderr.on('data', (chunk: Buffer) => problems.push(chunk));
  // Writing after `pg_restore` stopped reading fails; whether it opened is told by its exit.
  child.stdin.on('error', () => undefined);
  let reading = true;
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once('error', (error: NodeJS.ErrnoException) => {
      reading = false;
      reject(error.code === 'ENOENT' ? new DatabaseCopyError(toolMissing('pg_restore')) : error);
    });
    child.once('close', (code) => {
      reading = false;
      resolve(code);
    });
  });
  // A failure to start is told by `opened`; until then it must not count as unhandled.
  const settled = ended.then(
    () => undefined,
    () => undefined,
  );
  return {
    feed: async (chunk) => {
      if (!reading || child.stdin.destroyed) return;
      // `once` rejects on the stream's 'error', such as the EPIPE of a pg_restore that read all
      // it needed and stopped: that is no failure here, its exit says whether the copy opened.
      if (!child.stdin.write(chunk)) {
        await Promise.race([once(child.stdin, 'drain').catch(() => undefined), settled]);
      }
    },
    opened: async () => {
      child.stdin.end();
      const code = await ended;
      if (code === 0) return undefined;
      const said = Buffer.concat(problems).toString().trim().split('\n')[0] ?? '';
      return `it doesn't open as a database copy${said === '' ? '' : ` (${said})`}`;
    },
  };
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import semver from 'semver';
import { z } from 'zod';
import type { Clock } from '../clock/clock.js';

// The one check of a database before anything runs on it (ADR 0139): which core migrations it
// ran against the ones this PaperStack ships, and which PaperStack versions started on it. The
// api runs it before upgrading; the worker and the commands that open the database directly read
// the same state, so none of them disagrees about a database.

/** The core migrations this PaperStack ships, with Drizzle's journal. */
export const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

/**
 * The oldest PaperStack version this release upgrades a database from, or nothing when it
 * upgrades from any earlier one. Each release sets it in its own code; empty in v1.0.
 */
export const oldestVersionUpgradedFrom: string | undefined = undefined;

/** The core migrations this PaperStack ships, oldest first: each one's tag and when it was made (ms). */
export function shippedMigrations(): { tag: string; when: number }[] {
  return z
    .object({ entries: z.array(z.object({ tag: z.string(), when: z.number() })) })
    .parse(JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')))
    .entries;
}

/** When each core migration this PaperStack ships was made, as Drizzle records it (ms). */
export function shippedMigrationTimes(): number[] {
  return shippedMigrations().map(({ when }) => when);
}

/** What a database holds, as the check reads it without changing anything. */
export interface DatabaseState {
  /** Whether any core migration ran on it: false for an empty database. */
  migrated: boolean;
  /** How many core migrations it ran that this PaperStack doesn't ship: a newer one changed it. */
  unknownMigrations: number;
  /** How many core migrations this PaperStack ships that it hasn't run yet. */
  missingMigrations: number;
  /** When the newest core migration it ran was made (ms), as Drizzle records it; none if empty. */
  newestMigrationAt: number | undefined;
  /** The PaperStack versions that started on it, newest first; none before the table existed. */
  versions: string[];
}

/** Reads `client`'s database state. Changes nothing, and needs no lock. */
export async function readDatabaseState(client: pg.ClientBase): Promise<DatabaseState> {
  const applied = (await tableExists(client, 'drizzle.__drizzle_migrations'))
    ? (
        await client.query<{ at: string }>(
          'select created_at::text as at from drizzle.__drizzle_migrations',
        )
      ).rows.map(({ at }) => Number(at))
    : [];
  const shipped = new Set(shippedMigrationTimes());
  const ran = new Set(applied);
  const versions = (await tableExists(client, 'public.paperstack_versions'))
    ? (await client.query<{ version: string }>('select version from paperstack_versions')).rows
        .map(({ version }) => version)
        .filter((version) => semver.valid(version) !== null)
    : [];
  return {
    migrated: applied.length > 0,
    unknownMigrations: [...ran].filter((at) => !shipped.has(at)).length,
    missingMigrations: [...shipped].filter((at) => !ran.has(at)).length,
    newestMigrationAt: applied.length > 0 ? Math.max(...applied) : undefined,
    versions: semver.rsort(versions),
  };
}

/** Why a database is refused: a newer PaperStack changed it, it is too old, or not upgraded yet. */
export type RefusalReason = 'newer' | 'too_old' | 'not_upgraded';

/** Thrown when a database can't be used by this PaperStack; nothing was changed. Exits 1. */
export class DatabaseRefusedError extends Error {
  constructor(
    readonly lines: string[],
    readonly reason: RefusalReason,
  ) {
    super(lines.join('\n'));
    this.name = 'DatabaseRefusedError';
  }
}

/**
 * Why the api of PaperStack `own` refuses a database in `state`, if it does: a newer PaperStack
 * changed it, or it is older than `oldestUpgradedFrom` (a database with no version rows counts as
 * older than 1.0.0; an empty one is never too old). Going back to an older PaperStack is fine
 * while no migration happened in between.
 */
export function refusalOf(
  state: DatabaseState,
  own: string,
  oldestUpgradedFrom: string | undefined,
): DatabaseRefusedError | undefined {
  if (state.unknownMigrations > 0) return newerRefusal(state, own);
  if (oldestUpgradedFrom === undefined || !state.migrated) return undefined;
  const newest = state.versions[0];
  if (semver.gte(newest ?? '0.0.0', oldestUpgradedFrom)) return undefined;
  return new DatabaseRefusedError(
    [
      `This database was last run by ${newest === undefined ? 'a PaperStack older than 1.0.0' : `PaperStack ${newest}`}, but PaperStack ${own} only upgrades from PaperStack ${oldestUpgradedFrom} or newer.`,
    ],
    'too_old',
  );
}

/** Who uses a database without ever upgrading it: the worker, or a `paperstack` command. */
export type NonUpgrader = 'worker' | 'command';

/** How the refusals of each who never upgrades begin. */
const refusalStart: Record<NonUpgrader, string> = {
  worker: 'The worker:',
  command: 'paperstack:',
};

/**
 * Why `who` (the worker, or a `paperstack` command that opens the database directly) of PaperStack
 * `own` refuses a database in `state`, if it does: a newer PaperStack changed it (in the api's own
 * words), or it isn't upgraded to `own` yet, which only the api does. The first line begins with
 * `who`'s own start ("The worker:", "paperstack:").
 */
function refusalWithoutUpgrading(
  state: DatabaseState,
  own: string,
  who: NonUpgrader,
): DatabaseRefusedError | undefined {
  const refusal =
    state.unknownMigrations > 0
      ? newerRefusal(state, own)
      : state.missingMigrations > 0
        ? new DatabaseRefusedError(
            [
              `The database isn't upgraded to PaperStack ${own} yet. Start the api first: it does the upgrade (docker compose up -d).`,
            ],
            'not_upgraded',
          )
        : undefined;
  if (refusal === undefined) return undefined;
  const [first = '', ...rest] = refusal.lines;
  return new DatabaseRefusedError([`${refusalStart[who]} ${first}`, ...rest], refusal.reason);
}

/**
 * Reads the database at `databaseUrl` on a connection of its own, changing nothing, and throws
 * `refusalWithoutUpgrading`'s refusal for `who` of PaperStack `own`, if there is one.
 */
export async function refuseWithoutUpgrading(
  databaseUrl: string,
  own: string,
  who: NonUpgrader,
): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  let state: DatabaseState;
  try {
    state = await readDatabaseState(client);
  } finally {
    await client.end();
  }
  const refusal = refusalWithoutUpgrading(state, own, who);
  if (refusal !== undefined) throw refusal;
}

/** The refusal of a database a newer PaperStack changed, naming it when its newest row is newer. */
function newerRefusal(state: DatabaseState, own: string): DatabaseRefusedError {
  const newest = state.versions[0];
  const newer = newest !== undefined && semver.gt(newest, own) ? newest : undefined;
  return new DatabaseRefusedError(
    [
      `This database was upgraded by a newer PaperStack${newer === undefined ? '' : ` (${newer})`}, so PaperStack ${own} can't run on it.`,
      `Start ${newer === undefined ? 'that newer PaperStack' : `PaperStack ${newer} or newer`} again. To really go back, restore the backup you took before upgrading.`,
    ],
    'newer',
  );
}

/** Records that PaperStack `version` started on the database, at the time `clock` reads now. */
export async function recordStart(
  client: pg.ClientBase,
  version: string,
  clock: Pick<Clock, 'now'>,
): Promise<void> {
  await client.query(
    `insert into paperstack_versions (version, last_started_at) values ($1, $2)
     on conflict (version) do update set last_started_at = excluded.last_started_at`,
    [version, clock.now()],
  );
}

async function tableExists(client: pg.ClientBase, name: string): Promise<boolean> {
  const { rows } = await client.query<{ found: boolean }>(
    'select to_regclass($1) is not null as found',
    [name],
  );
  return rows[0]?.found === true;
}

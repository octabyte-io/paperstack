import { setTimeout as sleep } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { Clock } from '../clock/clock.js';
import { fillMissingSlugs } from '../organization/fill-missing-slugs.js';
import { paperstackVersion } from '../version.js';
import {
  type DatabaseState,
  DatabaseRefusedError,
  migrationsFolder,
  oldestVersionUpgradedFrom,
  readDatabaseState,
  recordStart,
  refusalOf,
  shippedMigrations,
  shippedMigrationTimes,
} from './database-check.js';
import {
  ConnectionLostError,
  CoreUpgradeFailedError,
  DatabaseUnreachableError,
  oneLine,
  reasonOf,
  UpgradeUnfinishedError,
} from './start-failures.js';
import { clearUnfinishedUpgrades, noteUnfinishedUpgrade } from './unfinished-upgrades.js';
import { isRealUpgrade, startUpgradeProgress, type UpgradeProgress } from './upgrade-progress.js';

/**
 * When the newest core migration this PaperStack carries was made (ISO), as Drizzle's journal has
 * it, the same time a migrated database keeps in `drizzle.__drizzle_migrations.created_at`.
 */
export function newestOwnMigrationAt(): string {
  return new Date(Math.max(...shippedMigrationTimes())).toISOString();
}

/**
 * Any fixed number, the same for every api, so only one api migrates at a time. Setting up a
 * plugin's data at Install takes it too (ADR 0066).
 */
export const migrationLockId = 7_412_001;
const connectAttempts = 10;
const connectRetryDelayMs = 1000;

const logger = new Logger('Migrations');

/** What the api's start adds to migrating the database. */
interface MigrateOptions {
  /** Runs under the lock after the core upgrade: the api's repair of the plugin logins, and more. */
  afterCore?: (client: pg.Client) => Promise<void>;
  /** The oldest PaperStack version this one upgrades from (the release's own unless a test sets one). */
  oldestUpgradedFrom?: string | undefined;
  /** The clock the progress lines and the start's notes are timed by (the real one unless a test moves its own). */
  clock?: Pick<Clock, 'now'> | undefined;
}

/** The steps after the core upgrade is committed, as the admin reads them when one fails. */
const afterCommit = {
  slugs: 'filling in missing short names',
  afterCore: "bringing the plugins' logins and data up to date",
  recordStart: 'noting that this version started',
} as const;

/**
 * Brings the database up to date with every committed migration.
 *
 * Waits briefly for the database to accept connections, then works under a Postgres advisory lock
 * on one dedicated connection, so apis booting at the same time take turns instead of racing
 * (Drizzle takes no lock). First, before changing anything, it refuses a database a newer
 * PaperStack changed, or one older than the oldest version this one upgrades from
 * (`DatabaseRefusedError`). Then it migrates (every pending core migration in one transaction),
 * fills in what a SQL migration can't (slugs made from names in code) and runs `afterCore`. Last,
 * it records that this PaperStack version started: a failed or refused start records nothing.
 * A real upgrade is told in the log as it goes (`upgrade-progress.ts`). Answers whether it was a
 * real upgrade (`isRealUpgrade`).
 *
 * A failure is told as what it means for the admin (`start-failures.ts`): the database can't be
 * reached, the connection dropped before the commit, the core upgrade failed (rolled back), or a
 * step after the commit failed (noted, so a second failure in a row asks to report it).
 */
export async function migrateDatabase(
  databaseUrl: string,
  {
    afterCore,
    oldestUpgradedFrom = oldestVersionUpgradedFrom,
    clock = new Clock(),
  }: MigrateOptions = {},
): Promise<{ upgraded: boolean }> {
  const client = await connectWithRetry(databaseUrl);
  // A connection that drops while no query runs is told here, not thrown as a crash; the query
  // that meets it fails with it.
  const connection = { dropped: false };
  client.on('error', () => (connection.dropped = true));
  let state: DatabaseState | undefined;
  let after: string | undefined;
  let progress: UpgradeProgress | undefined;
  try {
    await client.query('select pg_advisory_lock($1)', [migrationLockId]);
    state = await readDatabaseState(client);
    const refusal = refusalOf(state, paperstackVersion, oldestUpgradedFrom);
    if (refusal !== undefined) throw refusal;
    progress = startUpgradeProgress(state, paperstackVersion, clock);
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder });
    after = afterCommit.slugs;
    await fillMissingSlugs(db);
    after = afterCommit.afterCore;
    await afterCore?.(client);
    after = afterCommit.recordStart;
    await clearUnfinishedUpgrades(client);
    await recordStart(client, paperstackVersion, clock);
    progress.finish();
    await client.query('select pg_advisory_unlock($1)', [migrationLockId]);
    return { upgraded: isRealUpgrade(state) };
  } catch (error) {
    if (error instanceof DatabaseRefusedError) throw error;
    if (after !== undefined) {
      const again = await noteUnfinishedUpgrade(client, paperstackVersion, clock).catch(
        () => false,
      );
      throw new UpgradeUnfinishedError({ own: paperstackVersion, step: after, again }, error);
    }
    if (connection.dropped || connectionLost(error))
      throw new ConnectionLostError(paperstackVersion, error);
    throw coreFailure(error, state);
  } finally {
    progress?.stop();
    // Closing the connection also releases the lock if a failure left it held.
    await client.end();
  }
}

/** The failure of the core upgrade, naming the migration whose statement failed. */
function coreFailure(error: unknown, state: DatabaseState | undefined): CoreUpgradeFailedError {
  const query = error instanceof DrizzleQueryError ? error.query : undefined;
  const step =
    state === undefined
      ? 'checking the database before upgrading it'
      : ((query !== undefined ? failedMigration(query, state) : undefined) ??
        'keeping the list of migrations run');
  return new CoreUpgradeFailedError(
    {
      own: paperstackVersion,
      previous: state?.versions[0],
      step,
      said: reasonOf(error),
      details: query === undefined ? oneLine(String(error)) : oneLine(query),
    },
    { cause: error },
  );
}

/**
 * The tag of the migration `statement` belongs to: the first one still to run (newer than the
 * newest the database ran, as Drizzle decides), since a statement can appear in several.
 */
function failedMigration(statement: string, state: DatabaseState): string | undefined {
  const pending = readMigrationFiles({ migrationsFolder }).find(
    ({ folderMillis, sql }) =>
      folderMillis > (state.newestMigrationAt ?? 0) && sql.includes(statement),
  );
  return shippedMigrations().find(({ when }) => when === pending?.folderMillis)?.tag;
}

/** Whether `error` says the connection to the database went away (killed, shut down, reset). */
function connectionLost(error: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    const { code } = current as { code?: unknown };
    if (typeof code === 'string' && /^(57P0[123]|08|ECONNRESET$|EPIPE$)/.test(code)) return true;
    if (/connection terminated/i.test(current.message)) return true;
  }
  return false;
}

async function connectWithRetry(databaseUrl: string): Promise<pg.Client> {
  for (let attempt = 1; ; attempt++) {
    const client = new pg.Client({ connectionString: databaseUrl });
    try {
      await client.connect();
      return client;
    } catch (error) {
      if (attempt === connectAttempts) {
        throw new DatabaseUnreachableError(addressOf(databaseUrl), connectAttempts, error);
      }
      logger.warn(`Database not reachable yet (attempt ${String(attempt)}), retrying…`);
      await sleep(connectRetryDelayMs);
    }
  }
}

/** The database's host and port, as the admin wrote them (`postgres:5432`). */
function addressOf(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  return `${url.hostname}:${url.port === '' ? '5432' : url.port}`;
}

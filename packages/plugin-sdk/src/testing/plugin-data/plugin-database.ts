// A plugin's own data in a test environment, on PGlite, a real PostgreSQL inside Node (ADR 0099).
// Its real migrations run as an install runs them, through the same shared code: as the owner role
// in schema `plugin_<name>`, then the same table check and guard. That migrated database is saved
// once per test process (remembered by the migrations' contents) and each environment opens a
// fresh copy, where `ctx.db` and `ps.db` work as the plain role, kept to one organization's rows.
// Loaded only for a plugin with a `migrations/` folder.
import {
  migratePluginSchema,
  notInstalledBecause,
  type PluginMigration,
  pluginMigrationsOf,
} from '@paperstack/plugin-data';
import { organizationDatabase } from '@paperstack/plugin-data/organization-database';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import { connectionsOn, type FailureSwitch, sqlOn } from './pglite-connections.js';
import { PGliteHost } from './pglite-host.js';

/** The plugin whose data it is. */
interface DataPlugin {
  readonly name: string;
  readonly displayName: string;
}

/** A plugin's data in one test environment. */
export interface PluginData {
  /** `ctx.db` for work in `organizationId`, which the failure switch can break. */
  pluginDatabase(organizationId: string | undefined): NodePgDatabase;
  /** `ps.db` in `organizationId`: the same rules as `ctx.db`, never broken by the switch. */
  testDatabase(organizationId: string): NodePgDatabase;
  /** While `error` is set, every statement of the plugin's `ctx.db` fails with it. */
  fail(error: Error | undefined): void;
  close(): Promise<void>;
}

/** The PGlite thread of this test process, started on first use. */
let host: PGliteHost | undefined;

/** Each migrated database saved so far, by its schema and its migrations' contents. */
const migrated = new Map<string, Promise<number>>();

/** The schema and roles of plugin `name`'s data, named as PaperStack names them (ADR 0062, 0068). */
function namesOf(name: string) {
  const schema = `plugin_${name.replaceAll('-', '_')}`;
  return { schema, owner: `${schema}_owner`, plain: schema };
}

/**
 * Sets up plugin `name`'s schema and roles in a new database, as an install does, runs
 * `migrations` there as the owner role, and saves it. A failed or refused migration is thrown
 * with the message an install shows.
 */
async function migrate(
  pglite: PGliteHost,
  plugin: DataPlugin,
  migrations: readonly PluginMigration[],
): Promise<number> {
  const { schema, owner, plain } = namesOf(plugin.name);
  const db = await pglite.ask({ op: 'open' });
  const sql = sqlOn(pglite, db);
  try {
    const id = pg.escapeIdentifier;
    // PaperStack's doors shut, as for a plugin's logins: no rights in `public` or on the database.
    await sql.query(`CREATE ROLE ${id(owner)} NOLOGIN NOINHERIT`);
    await sql.query(`CREATE ROLE ${id(plain)} NOLOGIN NOINHERIT`);
    await sql.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await sql.query(`REVOKE ALL ON DATABASE ${id(await databaseName(sql))} FROM PUBLIC`);
    await sql.query(`CREATE SCHEMA ${id(schema)} AUTHORIZATION ${id(owner)}`);
    await sql.query('BEGIN');
    try {
      await sql.query(`SET LOCAL ROLE ${id(owner)}`);
      await migratePluginSchema(sql, { schema, plainLogin: plain }, migrations);
      await sql.query('COMMIT');
    } catch (error) {
      await sql.query('ROLLBACK');
      throw new Error(notInstalledBecause(plugin.displayName, error) ?? String(error), {
        cause: error,
      });
    }
    return await pglite.ask({ op: 'save', db });
  } finally {
    await pglite.ask({ op: 'close', db });
  }
}

async function databaseName(sql: ReturnType<typeof sqlOn>): Promise<string> {
  const { rows } = await sql.query('SELECT current_database() AS name');
  return String(rows[0]?.['name']);
}

/**
 * Starts plugin data for `plugin`, whose folder `folder` holds its `migrations/`, on PGlite loaded
 * from `pglite` (its address): a fresh copy of the migrated database. A folder that can't be read,
 * or a failed or refused migration, is thrown with PaperStack's message.
 */
export async function startPluginData(
  plugin: DataPlugin,
  folder: string,
  pglite: string,
): Promise<PluginData> {
  const read = await pluginMigrationsOf(folder);
  if ('problem' in read)
    throw new Error(`The plugin ${plugin.name} can’t be read: ${read.problem}`);
  host ??= new PGliteHost(pglite);
  const pgliteHost = host;
  const { schema, plain } = namesOf(plugin.name);
  const key = JSON.stringify([schema, read.migrations]);
  let saved = migrated.get(key);
  if (!saved) {
    saved = migrate(pgliteHost, plugin, read.migrations);
    migrated.set(key, saved);
  }
  const db = await pgliteHost.ask({ op: 'open', copyOf: await saved });
  await pgliteHost.ask({
    op: 'query',
    db,
    text: `SET ROLE ${pg.escapeIdentifier(plain)}; SET search_path TO ${pg.escapeIdentifier(schema)}`,
  });
  const failure: FailureSwitch = {};
  const connections = connectionsOn(pgliteHost, db);
  const pluginConnections = connections(failure);
  const testConnections = connections();
  return {
    pluginDatabase: (organizationId) => organizationDatabase(pluginConnections, organizationId),
    testDatabase: (organizationId) => organizationDatabase(testConnections, organizationId),
    fail: (error) => {
      failure.error = error;
    },
    close: () => pgliteHost.ask({ op: 'close', db }),
  };
}

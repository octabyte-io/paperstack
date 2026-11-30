// Running a plugin's migrations (ADR 0066) into its own schema, inside the caller's transaction,
// as Drizzle's own migrator would, then checking and guarding what they made (ADR 0071). The api
// runs it at install and upgrade on the plugin's owner login, and the SDK's test environment on
// PGlite (ADR 0099), so both refuse the same plugins with the same messages.
import pg from 'pg';
import type { PluginMigration } from './plugin-migrations.js';
import { guardPluginTables, PluginTablesRefusedError, type SqlClient } from './plugin-tables.js';

/** The journal table, inside the plugin's own schema (ADR 0066). */
export const journalTable = '__drizzle_migrations';

/** A plugin migration that failed, so nothing it or the ones before it did was kept. */
export class PluginMigrationFailedError extends Error {
  constructor(
    readonly tag: string,
    cause: unknown,
  ) {
    super(`migration ${tag} failed: ${cause instanceof Error ? cause.message : String(cause)}`, {
      cause,
    });
    this.name = 'PluginMigrationFailedError';
  }
}

/** The setting each statement is handed through, so its text never needs quoting. */
const statementSetting = 'paperstack.plugin_migration_statement';

/**
 * Runs each statement inside a PL/pgSQL block, where PostgreSQL itself refuses transaction
 * commands (`COMMIT`, `ROLLBACK`, a procedure that commits) and statements that can't run in a
 * transaction (`CREATE INDEX CONCURRENTLY`, `VACUUM`), so no statement can end the migration's
 * transaction halfway.
 */
const runStatement = `DO $paperstack$ BEGIN EXECUTE current_setting('${statementSetting}'); END $paperstack$`;

/**
 * Inside the caller's transaction on `client` (signed in as, or acting as, the plugin's owner
 * login), runs every migration of `migrations` the journal in `schema` doesn't have yet, names
 * without a schema meaning the plugin's own. Then checks the schema's shape and binds
 * `plainLogin` to one organization's rows (refused as {@link PluginTablesRefusedError}), and lets
 * it read and write every table in the schema but the journal. Answers how many ran; a failing one
 * is thrown as {@link PluginMigrationFailedError}, for the caller to roll everything back.
 */
export async function migratePluginSchema(
  client: SqlClient,
  { schema, plainLogin }: { schema: string; plainLogin: string },
  migrations: readonly PluginMigration[],
): Promise<number> {
  const inSchema = pg.escapeIdentifier(schema);
  const journal = `${inSchema}.${pg.escapeIdentifier(journalTable)}`;
  const plain = pg.escapeIdentifier(plainLogin);
  await client.query(`SET LOCAL search_path TO ${inSchema}`);
  await client.query(
    `CREATE TABLE IF NOT EXISTS ${journal} (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`,
  );
  const { rows } = await client.query(`SELECT max(created_at)::text AS last FROM ${journal}`);
  const last = Number(rows[0]?.['last'] ?? -1);
  const pending = migrations.filter((migration) => migration.when > last);
  for (const migration of pending) {
    for (const statement of migration.statements) {
      if (statement.trim() === '') continue;
      try {
        await client.query('SELECT set_config($1, $2, true)', [statementSetting, statement]);
        await client.query(runStatement);
      } catch (error) {
        throw new PluginMigrationFailedError(migration.tag, error);
      }
    }
    await client.query(`INSERT INTO ${journal} (hash, created_at) VALUES ($1, $2)`, [
      migration.hash,
      migration.when,
    ]);
  }
  // Inside this same transaction, so a refusal rolls back like a failed migration (ADR 0071).
  await guardPluginTables(client, { schema, plainLogin, exempt: journalTable });
  await client.query(`GRANT USAGE ON SCHEMA ${inSchema} TO ${plain}`);
  await client.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${inSchema} TO ${plain}`,
  );
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${inSchema} TO ${plain}`);
  await client.query(`REVOKE ALL ON TABLE ${journal} FROM ${plain}`);
  await client.query(
    `REVOKE ALL ON SEQUENCE ${inSchema}.${pg.escapeIdentifier(`${journalTable}_id_seq`)} FROM ${plain}`,
  );
  return pending.length;
}

/**
 * Why plugin `displayName` wasn't installed, as an install says it, when `error` is about the
 * plugin's own migrations (one failed, or the table check refused what they made); undefined for
 * any other error, which an install only logs.
 */
export function notInstalledBecause(displayName: string, error: unknown): string | undefined {
  if (!(error instanceof PluginMigrationFailedError || error instanceof PluginTablesRefusedError)) {
    return undefined;
  }
  return `${displayName}’s data couldn’t be set up, so it wasn’t installed: its ${error.message}`;
}

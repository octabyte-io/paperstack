// Plugin migrations (ADR 0066): the SQL files `drizzle-kit generate` makes, in the plugin's own
// `migrations/` folder with Drizzle's journal (`meta/_journal.json`), read by `@paperstack/plugin-data`
// with the rest of the plugin's folder. They run as the plugin's owner login in one transaction, recording what
// ran in a journal table inside the plugin's own schema, as Drizzle's own migrator would.
import { journalTable, migratePluginSchema, type PluginMigration } from '@paperstack/plugin-data';
import pg from 'pg';

/**
 * Where a plugin's data stands against its folder's migrations, by its journal: `up_to_date` when
 * the journal holds exactly the folder's migrations, `behind` when some of the folder's haven't run
 * yet, and `newer` when the journal lists one the folder lacks (an older folder put back), which
 * no migration run can fix.
 */
export type DataStanding = 'up_to_date' | 'behind' | 'newer';

/** Runs one SQL statement that takes no parameters and answers its rows. */
export type RunQuery = (text: string) => Promise<{ rows: Record<string, unknown>[] }>;

/**
 * Where the data in plugin schema `schema` stands against `migrations` (see {@link DataStanding}),
 * read with `query` (as core's own login, which may act as the plugin's owner login, or as that
 * login itself). A schema without a journal yet holds none.
 */
export async function dataStandingOf(
  query: RunQuery,
  schema: string,
  migrations: readonly PluginMigration[],
): Promise<DataStanding> {
  const journal = `${pg.escapeIdentifier(schema)}.${pg.escapeIdentifier(journalTable)}`;
  const { rows: found } = await query(
    `SELECT to_regclass(${pg.escapeLiteral(journal)}) IS NOT NULL AS found`,
  );
  const ran = new Set<number>();
  if (found[0]?.['found'] === true) {
    const { rows } = await query(`SELECT created_at::text AS "when" FROM ${journal}`);
    for (const row of rows) ran.add(Number(row['when']));
  }
  const known = new Set(migrations.map((migration) => migration.when));
  if ([...ran].some((when) => !known.has(when))) return 'newer';
  return [...known].every((when) => ran.has(when)) ? 'up_to_date' : 'behind';
}

/**
 * Runs every migration of `migrations` the journal in `schema` doesn't have yet, signed in at
 * `ownerUrl` as the plugin's owner login, all in one transaction with a 1 minute lock wait and a
 * 10 minute limit per statement (ADR 0084), names without a schema meaning the plugin's own. Then
 * checks the schema's shape and binds `plainLogin` to one organization's rows (refused as
 * `PluginTablesRefusedError`), and lets it read and write every table in the schema but the
 * journal. Answers how many ran; a failing one rolls everything back and is thrown as
 * `PluginMigrationFailedError`.
 */
export async function runPluginMigrations(
  ownerUrl: string,
  { schema, plainLogin }: { schema: string; plainLogin: string },
  migrations: readonly PluginMigration[],
): Promise<number> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '1min'");
    await client.query("SET LOCAL statement_timeout = '10min'");
    const ran = await migratePluginSchema(client, { schema, plainLogin }, migrations);
    await client.query('COMMIT');
    return ran;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

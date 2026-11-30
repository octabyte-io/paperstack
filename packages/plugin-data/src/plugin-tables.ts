// Every plugin row carries its organization (ADR 0071): after a plugin's migrations, inside their
// transaction, PaperStack checks the shape of the plugin's schema and binds its plain login to the
// organization set for each transaction, with row-level security. The api runs it at install and
// upgrade, and the SDK's test environment after a plugin's migrations (ADR 0099), so it takes any
// client that runs SQL.
import pg from 'pg';
import { organizationSetting } from './organization-setting.js';

/** Runs one SQL statement, given its parameters, and answers its rows: a node-postgres client or the like. */
export interface SqlClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

/** A plugin schema whose shape lets organizations' rows mix, so its migrations are refused. */
export class PluginTablesRefusedError extends Error {
  constructor(problems: readonly string[]) {
    super(problems.join('; '));
    this.name = 'PluginTablesRefusedError';
  }
}

/** The row-level security policy PaperStack puts on every plugin table; a plugin makes none. */
const policy = 'paperstack_organization';

/** The organization set for the transaction; an empty setting (none set) reads as NULL, matching no row. */
const setOrganization = `nullif(current_setting('${organizationSetting}', true), '')::uuid`;

/**
 * Refuses `schema` (thrown as {@link PluginTablesRefusedError}, every problem named) when a table
 * lacks a uuid `organization_id`, a unique index or constraint leaves it out (a single-column
 * primary key aside), a materialized view or foreign table would hold rows row-level security
 * can't guard, a table has a policy of its own, or a function or procedure runs as its owner
 * (`SECURITY DEFINER`, which would read every organization's rows past row-level security).
 * `exempt` (the migrations journal) is PaperStack's own and not checked.
 */
async function checkShape(client: SqlClient, schema: string, exempt: string): Promise<void> {
  const { rows } = await client.query(
    `WITH relations AS (
       SELECT c.oid, c.relname, c.relkind FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relname <> $2 AND c.relkind IN ('r', 'p', 'm', 'f')
     )
     SELECT problem FROM (
       SELECT r.relname AS name, 1 AS rank, CASE
           WHEN a.attname IS NULL THEN format('table %s has no organization_id column', r.relname)
           ELSE format('table %s has organization_id of type %s, not uuid', r.relname, format_type(a.atttypid, a.atttypmod))
         END AS problem
       FROM relations r
       LEFT JOIN pg_attribute a
         ON a.attrelid = r.oid AND a.attname = 'organization_id' AND NOT a.attisdropped
       WHERE r.relkind IN ('r', 'p') AND (a.attname IS NULL OR a.atttypid <> 'uuid'::regtype)
       UNION ALL
       SELECT r.relname, 1, format('%s %s can’t be guarded by row-level security; keep rows in tables',
           CASE r.relkind WHEN 'm' THEN 'materialized view' ELSE 'foreign table' END, r.relname)
       FROM relations r WHERE r.relkind IN ('m', 'f')
       UNION ALL
       SELECT r.relname, 2, format('unique index %s on table %s leaves out organization_id',
           i.relname, r.relname)
       FROM relations r
       JOIN pg_index x ON x.indrelid = r.oid
       JOIN pg_class i ON i.oid = x.indexrelid
       WHERE r.relkind IN ('r', 'p') AND (x.indisunique OR x.indisexclusion)
         AND NOT (x.indisprimary AND x.indnatts = 1)
         AND NOT EXISTS (
           SELECT 1 FROM pg_attribute a
           WHERE a.attrelid = r.oid AND a.attname = 'organization_id'
             AND a.attnum = ANY (x.indkey::smallint[]))
       UNION ALL
       SELECT r.relname, 3, format('table %s has a row-level security policy of its own (%s); PaperStack sets the only one',
           r.relname, p.polname)
       FROM relations r JOIN pg_policy p ON p.polrelid = r.oid
       WHERE p.polname <> $3
       UNION ALL
       SELECT f.proname, 4, format('%s %s runs as its owner (SECURITY DEFINER), getting past row-level security; drop SECURITY DEFINER',
           CASE f.prokind WHEN 'p' THEN 'procedure' ELSE 'function' END, f.proname)
       FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace
       WHERE n.nspname = $1 AND f.prosecdef
     ) found
     ORDER BY name, rank, problem`,
    [schema, exempt, policy],
  );
  if (rows.length > 0)
    throw new PluginTablesRefusedError(rows.map((row) => String(row['problem'])));
}

/**
 * Checks the shape of plugin schema `schema` (all but its `exempt` journal), then switches
 * row-level security on for every table in it and binds `plainLogin` to the organization set for
 * the transaction: other organizations' rows are invisible and can't be written, and with none
 * set nothing is. Views see through the eyes of whoever reads them, so they keep to the same rows.
 * The owner login owns the tables and isn't bound. Runs inside the caller's transaction, any
 * number of times.
 */
export async function guardPluginTables(
  client: SqlClient,
  { schema, plainLogin, exempt }: { schema: string; plainLogin: string; exempt: string },
): Promise<void> {
  await checkShape(client, schema, exempt);
  const { rows } = await client.query(
    `SELECT c.relname AS name, c.relkind AS kind FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relname <> $2 AND c.relkind IN ('r', 'p', 'v')
     ORDER BY c.relname`,
    [schema, exempt],
  );
  const plain = pg.escapeIdentifier(plainLogin);
  for (const row of rows) {
    const [name, kind] = [String(row['name']), String(row['kind'])];
    const relation = `${pg.escapeIdentifier(schema)}.${pg.escapeIdentifier(name)}`;
    if (kind === 'v') {
      await client.query(`ALTER VIEW ${relation} SET (security_invoker = true)`);
      continue;
    }
    await client.query(`ALTER TABLE ${relation} ENABLE ROW LEVEL SECURITY`);
    await client.query(`DROP POLICY IF EXISTS ${policy} ON ${relation}`);
    await client.query(
      `CREATE POLICY ${policy} ON ${relation} TO ${plain}
       USING (organization_id = ${setOrganization}) WITH CHECK (organization_id = ${setOrganization})`,
    );
  }
}

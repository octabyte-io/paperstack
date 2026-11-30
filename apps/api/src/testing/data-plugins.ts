import pg from 'pg';
import {
  makePluginSchema,
  pluginLoginsOf,
  pluginLoginUrl,
  pluginSchemaOf,
} from '../plugins/plugin-logins.js';
import { runPluginMigrations } from '../plugins/plugin-migrations.js';
import { type PluginLoginKind, SecretsKey } from '../secrets/secrets.js';
import { claimPluginName } from './plugin-names.js';
import { type TestPluginsFolder, testManifest } from './plugins-folder.js';
import { queryTestDatabase } from './postgres.js';
import { testSecretsKey } from './test-api-env.js';

/** Test plugin migrations, by tag, oldest first: each the statements Drizzle's breakpoints cut it into. */
export type TestMigrations = Record<string, readonly string[]>;

/** When the first test migration was made; each next one a second later. */
const firstWhen = 1_760_000_000_000;

/** The `migrations/` folder `drizzle-kit generate` would make for `migrations`, with its journal. */
function migrationFiles(migrations: TestMigrations): Record<string, string> {
  const tags = Object.keys(migrations);
  const journal = {
    version: '7',
    dialect: 'postgresql',
    entries: tags.map((tag, idx) => ({
      idx,
      version: '7',
      when: firstWhen + idx * 1000,
      tag,
      breakpoints: true,
    })),
  };
  return {
    'migrations/meta/_journal.json': JSON.stringify(journal, null, 2),
    ...Object.fromEntries(
      Object.entries(migrations).map(([tag, statements]) => [
        `migrations/${tag}.sql`,
        statements.join('\n--> statement-breakpoint\n'),
      ]),
    ),
  };
}

/**
 * Adds test plugin `name`, keeping its data with `migrations`, with `code` as its `index.js` and
 * `fields` added to its manifest. `name` must be one no other test file uses (`claimPluginName`).
 */
export async function addDataPlugin(
  folder: TestPluginsFolder,
  name: string,
  migrations: TestMigrations,
  code?: string,
  fields: Record<string, unknown> = {},
): Promise<void> {
  await claimPluginName(name);
  await folder.add(name, {
    manifest: testManifest(name, fields),
    ...(code === undefined ? {} : { code }),
    files: migrationFiles(migrations),
  });
}

/**
 * A plugin table of notes, as `drizzle-kit generate` writes it for a table declared with the SDK's
 * organization column helper.
 */
export const notesTable = `CREATE TABLE "notes" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL, "organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL, "body" text NOT NULL);`;

/** The statement that makes the rest of a connection's work for organization `id`, as `ctx.db` does. */
export const inOrganization = (id: string) =>
  `select set_config('paperstack.organization_id', '${id}', false)`;

/**
 * The test-only "Broken" plugin's migrations (never shipped with the real plugins): its second
 * migration fails after a statement that would have succeeded.
 */
export const brokenMigrations: TestMigrations = {
  '0000_notes': [notesTable],
  '0001_more_notes': [
    'CREATE TABLE "more_notes" ("id" uuid PRIMARY KEY, "organization_id" uuid NOT NULL);',
    'SELECT 1 / 0;',
  ],
};

/** The address of the test database at `databaseUrl`, signed in as plugin `name`'s `kind` login. */
export function pluginLogin(databaseUrl: string, name: string, kind: PluginLoginKind): string {
  return pluginLoginUrl(databaseUrl, name, kind, new SecretsKey(testSecretsKey));
}

/**
 * Runs each of `statements` in turn on one connection signed in at `url`: answers the last one's
 * rows, or PostgreSQL's message for the first one refused (connecting included).
 */
export async function runAs(
  url: string,
  ...statements: string[]
): Promise<{ rows: Record<string, unknown>[] } | { refused: string }> {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    let rows: Record<string, unknown>[] = [];
    for (const statement of statements) {
      rows = (await client.query<Record<string, unknown>>(statement)).rows;
    }
    return { rows };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** What is left in the database at `databaseUrl` of plugin `name`'s data: its schema and its logins. */
export async function pluginDataOf(
  databaseUrl: string,
  name: string,
): Promise<{ schema: string | null; logins: string[] }> {
  const logins = pluginLoginsOf(name);
  const [schema] = await queryTestDatabase(
    databaseUrl,
    `select n.nspname as name, r.rolname as owner from pg_namespace n
     join pg_roles r on r.oid = n.nspowner where n.nspname = $1`,
    [pluginSchemaOf(name)],
  );
  const found = await queryTestDatabase(
    databaseUrl,
    'select rolname from pg_roles where rolname = any($1) order by rolname',
    [[logins.owner, logins.plain]],
  );
  return {
    schema: schema === undefined ? null : `${String(schema.name)} owned by ${String(schema.owner)}`,
    logins: found.map(({ rolname }) => String(rolname)),
  };
}

/**
 * Leaves plugin `name` (claimed for this test file) with a note kept for organization
 * `organizationId` in the database at `databaseUrl`, as if it had been installed there, written
 * one and been uninstalled keeping its data; no folder is needed. Its schema and logins are made
 * when missing, and its notes table is set up as its migration would.
 */
export async function keepNotes(
  databaseUrl: string,
  name: string,
  organizationId: string,
): Promise<void> {
  await claimPluginName(name);
  const key = new SecretsKey(testSecretsKey);
  const schema = pluginSchemaOf(name);
  const core = new pg.Client({ connectionString: databaseUrl });
  await core.connect();
  try {
    const { rowCount } = await core.query('select 1 from pg_namespace where nspname = $1', [
      schema,
    ]);
    if (rowCount === 0) await makePluginSchema(core, name, key);
  } finally {
    await core.end();
  }
  const ownerUrl = pluginLoginUrl(databaseUrl, name, 'owner', key);
  const migration = { tag: '0000_notes', when: firstWhen, statements: [notesTable], hash: 'notes' };
  await runPluginMigrations(ownerUrl, { schema, plainLogin: pluginLoginsOf(name).plain }, [
    migration,
  ]);
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    await owner.query(`insert into ${schema}.notes (organization_id, body) values ($1, 'Kept')`, [
      organizationId,
    ]);
  } finally {
    await owner.end();
  }
}

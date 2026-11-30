import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { pluginMigrationsOf } from '@paperstack/plugin-data';
import pg from 'pg';
import {
  pluginLoginsOf,
  pluginLoginUrl,
  pluginSchemaOf,
  makePluginSchema,
  pluginSchemaExists,
} from '../plugins/plugin-logins.js';
import { runPluginMigrations } from '../plugins/plugin-migrations.js';
import type { SecretsKey } from '../secrets/secrets.js';

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

interface Journal {
  entries: { tag: string }[];
}

/**
 * Brings a test database to the state of an older install: every committed migration up to and
 * including the one tagged `lastTag` (`'0003_documents'`), recorded as Drizzle records them, so a
 * later boot applies only the newer ones. For upgrade tests.
 */
export async function migrateUpTo(databaseUrl: string, lastTag: string): Promise<void> {
  const folder = await mkdtemp(path.join(tmpdir(), 'paperstack-migrations-'));
  try {
    await cp(migrationsFolder, folder, { recursive: true });
    const journalFile = path.join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalFile, 'utf8')) as Journal;
    const last = journal.entries.findIndex((entry) => entry.tag === lastTag);
    if (last === -1) throw new Error(`No migration is tagged ${lastTag}`);
    journal.entries = journal.entries.slice(0, last + 1);
    await writeFile(journalFile, JSON.stringify(journal));

    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await migrate(drizzle({ client }), { migrationsFolder: folder });
    } finally {
      await client.end();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Brings plugin `name`'s data in a test database to the state of an older install, as
 * {@link migrateUpTo} does core's: makes its schema and logins (passwords from `key`) as an install
 * does, unless they are there, then runs the plugin migrations in the plugin folder at
 * `pluginFolder` up to and including the one tagged `lastTag` that haven't run yet, as the
 * plugin's owner login, recorded in its own journal, so a later boot applies only the newer ones.
 */
export async function migratePluginUpTo(
  databaseUrl: string,
  {
    name,
    pluginFolder,
    lastTag,
    key,
  }: { name: string; pluginFolder: string; lastTag: string; key: SecretsKey },
): Promise<void> {
  const read = await pluginMigrationsOf(pluginFolder);
  if ('problem' in read) throw new Error(`${pluginFolder}: ${read.problem}`);
  const last = read.migrations.findIndex((migration) => migration.tag === lastTag);
  if (last === -1) throw new Error(`No migration of ${pluginFolder} is tagged ${lastTag}`);
  const schema = pluginSchemaOf(name);
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    if (!(await pluginSchemaExists(client, schema))) await makePluginSchema(client, name, key);
  } finally {
    await client.end();
  }
  await runPluginMigrations(
    pluginLoginUrl(databaseUrl, name, 'owner', key),
    { schema, plainLogin: pluginLoginsOf(name).plain },
    read.migrations.slice(0, last + 1),
  );
}

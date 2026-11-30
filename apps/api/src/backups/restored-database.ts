import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { HintedFailure } from '../cli/command.js';
import { readDatabaseState } from '../database/database-check.js';
import { installedPlugins, pluginSecrets } from '../database/schema/index.js';
import { type Secrets, unreadable } from '../secrets/secrets.js';
import { DatabaseLoadError, loadDatabaseCopy } from './database-copy.js';
import { notRestorableFailure } from './restore-refusals.js';

// The restored database a restore builds in the side database (ADR 0147), before the swap.

/** The plugin secrets of one plugin no secrets key of the install opens. */
export interface UnreadableSecrets {
  plugin: string;
  secrets: number;
}

/**
 * Loads the backup's database copy `databaseCopy` into the side database `side`, refusing what
 * goes wrong, and a copy with a core migration this PaperStack doesn't ship: the api would refuse
 * to start on it (ADR 0139), whatever the manifest of `version`'s backup says.
 */
export async function loadRestoredDatabase(
  side: string,
  { databaseCopy, version }: { databaseCopy: string; version: string },
  path: string | undefined,
  stop: AbortSignal | undefined,
): Promise<void> {
  try {
    await loadDatabaseCopy(side, databaseCopy, path, stop);
  } catch (error) {
    if (!(error instanceof DatabaseLoadError)) throw error;
    throw new HintedFailure(
      'internal_error',
      `the database copy couldn't be loaded: ${error.message}`,
      'nothing was changed; run the same restore again once the cause is fixed.',
    );
  }
  const client = new pg.Client({ connectionString: side });
  await client.connect();
  try {
    const { unknownMigrations } = await readDatabaseState(client);
    if (unknownMigrations > 0) throw notRestorableFailure({ code: 'backup_newer', version });
  } finally {
    await client.end();
  }
}

/**
 * The plugin secrets in the database `databaseUrl` that no key of `secrets` opens, counted by
 * plugin.
 */
export async function unreadableSecretsIn(
  databaseUrl: string,
  secrets: Secrets,
): Promise<UnreadableSecrets[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const rows = await drizzle({ client })
      .select({
        organizationId: installedPlugins.organizationId,
        plugin: installedPlugins.name,
        key: pluginSecrets.key,
        value: pluginSecrets.value,
      })
      .from(pluginSecrets)
      .innerJoin(installedPlugins, eq(installedPlugins.id, pluginSecrets.installedPluginId));
    const counts = new Map<string, number>();
    for (const { organizationId, plugin, key, value } of rows) {
      if (secrets.unlock(value, { organizationId, plugin, key }) !== unreadable) continue;
      counts.set(plugin, (counts.get(plugin) ?? 0) + 1);
    }
    return [...counts]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([plugin, count]) => ({ plugin, secrets: count }));
  } finally {
    await client.end();
  }
}

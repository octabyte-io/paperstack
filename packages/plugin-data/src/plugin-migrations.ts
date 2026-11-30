// Plugin migrations (ADR 0066): the SQL files `drizzle-kit generate` makes, in the plugin's own
// `migrations/` folder with Drizzle's journal (`meta/_journal.json`), read as data with the rest of
// the plugin's folder: by the api at install and upgrade, and by the SDK's test environment.
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

/** One plugin migration file, as the journal lists it. */
export interface PluginMigration {
  /** Its file name without `.sql`, such as `0000_tagged_documents`. */
  readonly tag: string;
  /** When drizzle-kit made it (milliseconds), which orders migrations and is saved in the journal. */
  readonly when: number;
  /** The SQL file's text cut at Drizzle's `--> statement-breakpoint` lines. */
  readonly statements: readonly string[];
  /** The SHA-256 of the file's text, saved in the journal as Drizzle does. */
  readonly hash: string;
}

const journalFile = 'migrations/meta/_journal.json';

const journalSchema = z.object({
  entries: z.array(
    z.object({
      tag: z.string().regex(/^[A-Za-z0-9_-]+$/),
      when: z.number().int().nonnegative(),
    }),
  ),
});

/**
 * The plugin migrations in the plugin folder at `path`, oldest first; none when it has no
 * `migrations/` folder. A journal that can't be read, lists a file that is missing, or isn't in
 * time order is a problem with the folder.
 */
export async function pluginMigrationsOf(
  path: string,
): Promise<{ migrations: PluginMigration[] } | { problem: string }> {
  const folder = join(path, 'migrations');
  const hasFolder = await stat(folder).then(
    (found) => found.isDirectory(),
    () => false,
  );
  if (!hasFolder) return { migrations: [] };
  let journal: unknown;
  try {
    journal = JSON.parse(await readFile(join(path, journalFile), 'utf8'));
  } catch {
    return { problem: `${journalFile} is missing or not valid JSON` };
  }
  const read = journalSchema.safeParse(journal);
  if (!read.success) return { problem: `${journalFile} isn’t a Drizzle journal` };
  const migrations: PluginMigration[] = [];
  for (const { tag, when } of read.data.entries) {
    const before = migrations.at(-1);
    if (before !== undefined && when <= before.when) {
      return { problem: `${journalFile} lists ${tag} out of time order` };
    }
    let text: string;
    try {
      text = await readFile(join(folder, `${tag}.sql`), 'utf8');
    } catch {
      return { problem: `migrations/${tag}.sql is missing` };
    }
    migrations.push({
      tag,
      when,
      statements: text.split('--> statement-breakpoint'),
      hash: createHash('sha256').update(text).digest('hex'),
    });
  }
  return { migrations };
}

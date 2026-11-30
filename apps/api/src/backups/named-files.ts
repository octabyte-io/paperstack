import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

// The stored files a database names, for a restore (ADR 0129): with `--replace` the old install's
// files the restored database no longer names are put on the "files waiting to be deleted" list,
// and so are the files a restore that failed before its swap had already put back.

/**
 * Every storage key a backup copies and a restored database names: each version's file and
 * thumbnail, and each organization's logo (`logoKey`'s `<organizationId>/logos/<logoId>`). An
 * export's ZIP is never in a backup (ADR 0142), so a restored export keeps none.
 */
export const namedKeys = `
  select storage_key as key from document_versions
  union select thumbnail_key from document_versions where thumbnail_key is not null
  union select id::text || '/logos/' || logo_id::text from organizations where logo_id is not null`;

/**
 * The ZIP keys (`exportStorageKey`'s `exports/<organizationId>/<exportId>`) of the exports still to
 * be built, which the worker writes once the restore is done.
 */
export const exportsToBuildKeys = `
  select 'exports/' || organization_id::text || '/' || id::text from exports
  where state in ('waiting', 'running')`;

/** Every key the install names now: `namedKeys` and its exports' ZIPs. */
const keysInUse = `${namedKeys} union select storage_key from exports where storage_key is not null`;

/**
 * The old install's files a restore with `--replace` may leave behind, from the install `db`
 * reads: every key it names (its exports' ZIPs too), and every key already waiting to be deleted.
 */
export async function oldFilesOf(db: NodePgDatabase): Promise<string[]> {
  const { rows } = await db.execute<{ key: string }>(
    sql.raw(`${keysInUse} union select key from files_to_delete`),
  );
  return rows.map(({ key }) => key);
}

/** Keys listed in one go. */
const batchSize = 1000;

/**
 * Puts the files `keys`, put into storage by a restore that then failed before its swap, on the
 * "files waiting to be deleted" list of the install `db` reads: all but those it names itself.
 */
export async function listUnnamedForDeleting(
  db: NodePgDatabase,
  keys: readonly string[],
): Promise<void> {
  for (let at = 0; at < keys.length; at += batchSize) {
    const batch = keys.slice(at, at + batchSize);
    await db.execute(
      sql`insert into files_to_delete (key)
          select put.key from unnest(${sql.param(batch)}::text[]) as put(key)
          where put.key not in (${sql.raw(keysInUse)})
          on conflict do nothing`,
    );
  }
}

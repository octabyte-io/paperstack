import { queryTestDatabase } from './postgres.js';

/**
 * Puts `count` documents with a 1 KB PDF version 1 straight into the database and answers their
 * ids. Each is titled `Document <createdAt or now> #<n>` with that title plus `.pdf` as its file
 * name, added by `userId` at `createdAt` (a Postgres timestamp; `now()` if left out). The version
 * keeps the same file name and no Change note; `olderInstall` leaves both out, for an install from
 * before versions kept them.
 */
export async function addDocuments(
  databaseUrl: string,
  to: { organizationId: string; userId: string },
  count: number,
  createdAt?: string,
  { olderInstall = false } = {},
): Promise<string[]> {
  const at = createdAt ? `'${createdAt}'::timestamptz` : 'now()';
  const [fileNameColumn, fileName] = olderInstall ? ['', ''] : [', file_name', ', file_name'];
  const title = `'Document ' || ${createdAt ? `'${createdAt}'` : `'now'`} || ' #' || n`;
  const rows = await queryTestDatabase(
    databaseUrl,
    `with added as (
       insert into documents (organization_id, title, file_name, created_by, created_at,
                              updated_by, updated_at)
       select '${to.organizationId}', ${title}, ${title} || '.pdf', '${to.userId}', ${at},
              '${to.userId}', ${at}
       from generate_series(1, ${String(count)}) as n
       returning id, organization_id, file_name, created_by, created_at
     ), versions as (
       insert into document_versions (document_id, organization_id, version_number, storage_key,
                                      mime_type, size_bytes, sha256, created_by,
                                      created_at${fileNameColumn})
       select id, organization_id, 1, id::text, 'application/pdf', 1024, '${'a'.repeat(64)}',
              created_by, created_at${fileName}
       from added
     )
     select id::text from added`,
  );
  return rows.map((row) => String(row.id));
}

/** Adds another organization with one user, Bo Chen, straight into the database. */
export async function addOtherOrganization(
  databaseUrl: string,
): Promise<{ organizationId: string; userId: string }> {
  const [other] = await queryTestDatabase(
    databaseUrl,
    `with organization as (insert into organizations (name) values ('Other Co') returning id),
          person as (insert into users (name, email, password_hash)
                     values ('Bo Chen', 'bo-' || gen_random_uuid() || '@example.com', 'x') returning id)
     select organization.id::text as organization, person.id::text as person
     from organization, person`,
  );
  return { organizationId: String(other?.organization), userId: String(other?.person) };
}

/**
 * Puts documents straight into the trash, as moved there by `userId` at `deletedAt` (a Postgres
 * timestamp), for tests that need a trash time the api can't set.
 */
export async function putInTrash(
  databaseUrl: string,
  ids: readonly string[],
  by: { userId: string },
  deletedAt: string,
): Promise<void> {
  await queryTestDatabase(
    databaseUrl,
    `update documents set deleted_at = $1::timestamptz, deleted_by = $2 where id = any($3::uuid[])`,
    [deletedAt, by.userId, ids],
  );
}

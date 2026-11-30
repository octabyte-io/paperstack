import { and, desc, eq, exists, isNull, notInArray, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Database } from '../database/database.js';
import { documents, events, folders } from '../database/schema/index.js';

/** The audit entries table, or an alias of it: the columns judged. */
interface EntriesTable {
  organizationId: AnyPgColumn;
  subjectKind: AnyPgColumn;
  subjectId: AnyPgColumn;
}

/**
 * Where an entry of `table` is about nothing hidden from plugins (ADR 0061), the folders
 * `hiddenFolderIds` being every limited folder and all inside them: an entry about a document is
 * left out when the document is limited or sits in a hidden folder; one about a folder, when the
 * folder is hidden; any other entry is kept. A document or folder already gone is judged as its
 * latest kept event was, and as hidden when none is kept, as plugins hear events (see
 * `pluginsMaySee`).
 */
export function inPluginSight(
  db: Database['db'],
  table: EntriesTable,
  hiddenFolderIds: readonly string[],
): SQL {
  // A malformed subject id finds no row rather than failing the cast.
  const subjectUuid = sql`case when pg_input_is_valid(${table.subjectId}, 'uuid')
    then ${table.subjectId}::uuid end`;
  const notHidden = (column: typeof documents.folderId | typeof folders.id) =>
    hiddenFolderIds.length === 0 ? undefined : notInArray(column, [...hiddenFolderIds]);
  const sameDocument = and(
    eq(documents.organizationId, table.organizationId),
    sql`${documents.id} = ${subjectUuid}`,
  );
  const sameFolder = and(
    eq(folders.organizationId, table.organizationId),
    sql`${folders.id} = ${subjectUuid}`,
  );
  const lastEventMaySee = (kind: 'document' | 'folder') =>
    sql`coalesce((${db
      .select({ maySee: events.pluginsMaySee })
      .from(events)
      .where(
        and(
          eq(events.organizationId, table.organizationId),
          eq(events.subjectKind, kind),
          eq(events.subjectId, table.subjectId),
        ),
      )
      .orderBy(desc(events.id))
      .limit(1)}), false)`;
  const judged = (
    kind: 'document' | 'folder',
    found: SQL | undefined,
    open: SQL | undefined,
    from: typeof documents | typeof folders,
  ) =>
    and(
      eq(table.subjectKind, kind),
      or(
        exists(
          db
            .select({ one: sql`1` })
            .from(from)
            .where(and(found, open)),
        ),
        and(
          sql`not ${exists(
            db
              .select({ one: sql`1` })
              .from(from)
              .where(found),
          )}`,
          lastEventMaySee(kind),
        ),
      ),
    );
  return or(
    sql`${table.subjectKind} not in ('document', 'folder')`,
    judged(
      'document',
      sameDocument,
      and(
        eq(documents.limited, false),
        or(isNull(documents.folderId), notHidden(documents.folderId)),
      ),
      documents,
    ),
    judged('folder', sameFolder, notHidden(folders.id), folders),
  ) as SQL;
}

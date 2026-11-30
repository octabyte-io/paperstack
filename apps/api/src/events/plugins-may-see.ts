import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import { documents, events, folders } from '../database/schema/index.js';
import { isDocumentId } from '../documents/document-not-found.js';
import { foldersHiddenFromPlugins } from '../sight/sight.service.js';
import type { EventSubjectKind } from './event-subject-kinds.js';

/** What an event about to be saved is about. */
interface About {
  subjectKind: EventSubjectKind;
  subjectId: string;
}

const keyOf = ({ subjectKind, subjectId }: About) => `${subjectKind} ${subjectId}`;

/** Most ids in one query, keeping its parameters well below Postgres's limit. */
const idsPerQuery = 1000;

/** `ids` in pieces of at most {@link idsPerQuery}. */
const chunksOf = (ids: readonly string[]): string[][] =>
  Array.from({ length: Math.ceil(ids.length / idsPerQuery) }, (_, at) =>
    ids.slice(at * idsPerQuery, (at + 1) * idsPerQuery),
  );

/**
 * Whether plugins may hear each of `about`, events of organization `organizationId` about to be
 * saved through `db` (the change's own transaction, so judged right after the change; ADR 0061),
 * in the same order. An event about a document is a no when the document is limited or sits in a
 * folder hidden from plugins; one about a folder, when the folder is hidden from plugins; any other
 * event is a yes. A document or folder already gone (deleted) is judged as its latest saved event
 * was, and as a no when none is kept, so the end of a hidden one never reaches a plugin.
 */
export async function pluginsMaySee(
  db: Queryable,
  organizationId: string,
  about: readonly About[],
): Promise<boolean[]> {
  // Only a uuid can be a document's or folder's id; any other is judged as one gone.
  const idsOf = (kind: EventSubjectKind) => [
    ...new Set(
      about
        .filter((one) => one.subjectKind === kind && isDocumentId(one.subjectId))
        .map((one) => one.subjectId),
    ),
  ];
  const documentIds = idsOf('document');
  const folderIds = idsOf('folder');
  if (documentIds.length === 0 && folderIds.length === 0) return about.map(() => true);
  const hidden = await foldersHiddenFromPlugins(db, organizationId);
  const seen = new Map<string, boolean>();
  for (const chunk of chunksOf(documentIds)) {
    const rows = await db
      .select({ id: documents.id, folderId: documents.folderId, limited: documents.limited })
      .from(documents)
      .where(and(eq(documents.organizationId, organizationId), inArray(documents.id, chunk)));
    for (const { id, folderId, limited } of rows) {
      const inSight = !limited && (folderId === null || !hidden.has(folderId));
      seen.set(keyOf({ subjectKind: 'document', subjectId: id }), inSight);
    }
  }
  for (const chunk of chunksOf(folderIds)) {
    const rows = await db
      .select({ id: folders.id })
      .from(folders)
      .where(and(eq(folders.organizationId, organizationId), inArray(folders.id, chunk)));
    for (const { id } of rows)
      seen.set(keyOf({ subjectKind: 'folder', subjectId: id }), !hidden.has(id));
  }
  const gone = about.filter(
    (one) =>
      (one.subjectKind === 'document' || one.subjectKind === 'folder') && !seen.has(keyOf(one)),
  );
  const judged = await lastJudged(db, organizationId, gone);
  for (const one of gone) seen.set(keyOf(one), judged.get(keyOf(one)) ?? false);
  return about.map((one) => seen.get(keyOf(one)) ?? true);
}

/** How the latest saved event about each of `about` (in `organizationId`) was judged, by key. */
async function lastJudged(
  db: Queryable,
  organizationId: string,
  about: readonly About[],
): Promise<Map<string, boolean>> {
  const judged = new Map<string, boolean>();
  for (const chunk of chunksOf([...new Set(about.map(({ subjectId }) => subjectId))])) {
    const rows = await db
      .selectDistinctOn([events.subjectKind, events.subjectId], {
        subjectKind: events.subjectKind,
        subjectId: events.subjectId,
        pluginsMaySee: events.pluginsMaySee,
      })
      .from(events)
      .where(and(eq(events.organizationId, organizationId), inArray(events.subjectId, chunk)))
      .orderBy(events.subjectKind, events.subjectId, desc(events.id));
    for (const row of rows) judged.set(keyOf(row), row.pluginsMaySee);
  }
  return judged;
}

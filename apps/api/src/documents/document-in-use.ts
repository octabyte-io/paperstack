import { and, eq, inArray, isNotNull, isNull, notInArray, or, type SQL, sql } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import {
  documentPeople,
  documents,
  type FolderLevel,
  folderLevels,
} from '../database/schema/index.js';
import { reaches } from '../sight/levels.js';
import type { Sight } from '../sight/sight.js';

/**
 * The id of the document being read, written out in full: drizzle leaves a column inside `sql`
 * unqualified in a one-table select, which inside these sub-queries would read the wrong table.
 */
const documentId = sql`"documents"."id"`;

/**
 * Where a limited document names membership `membershipId` with one of `levels` (any level when
 * left out).
 */
const names = (membershipId: string, levels?: readonly FolderLevel[]): SQL =>
  sql`exists (select 1 from ${documentPeople}
    where ${documentPeople.documentId} = ${documentId}
      and ${documentPeople.membershipId} = ${membershipId}
      ${levels === undefined ? sql`` : sql`and ${inArray(documentPeople.level, [...levels])}`})`;

/**
 * Where `sight` sees a document: at the top, or in a folder not hidden from the person (see the
 * ADR on folder access being decided in one place), and, when the document is limited, named on
 * it (see the ADR on a document's access being its own table checked inside Sight); a plugin sees
 * no limited document. Nothing to check for the Owner and Admins.
 */
function seenBy(sight: Sight): SQL | undefined {
  const hidden = sight.hiddenFolderIds;
  const inSeenFolder =
    hidden.length === 0
      ? undefined
      : or(isNull(documents.folderId), notInArray(documents.folderId, hidden));
  const { membershipId } = sight;
  if (membershipId === undefined) return inSeenFolder;
  return and(
    inSeenFolder,
    membershipId === null
      ? eq(documents.limited, false)
      : or(eq(documents.limited, false), names(membershipId)),
  );
}

/**
 * Documents in use that `sight` sees: not in the trash (see the ADR on deleting moving a document
 * to the trash), not in a folder hidden from the person, and not limited to others.
 */
export function inUse(sight: Sight): SQL {
  const seen = seenBy(sight);
  const kept = isNull(documents.deletedAt);
  return seen === undefined ? kept : sql`(${kept} and ${seen})`;
}

/** One of the organization's documents in use that `sight` sees, by a well-formed id. */
export const documentInUse = (sight: Sight, organizationId: string, id: string) =>
  and(eq(documents.id, id), eq(documents.organizationId, organizationId), inUse(sight));

/**
 * Documents in the trash that `sight` sees there: in a folder the person can see as it is now (or
 * at the top), not limited to others, and, unless the person is the Owner or an Admin, not left
 * to them alone by a folder delete (see the ADR on hidden folders never blocking a name and the
 * trash keeping their documents hidden).
 */
export const inTrash = (sight: Sight): SQL | undefined =>
  and(
    isNotNull(documents.deletedAt),
    seenBy(sight),
    sight.seesEverything ? undefined : eq(documents.leftToOwnerAndAdmins, false),
  );

/** One of the organization's documents in the trash that `sight` sees there, by a well-formed id. */
export const documentInTrash = (sight: Sight, organizationId: string, id: string) =>
  and(eq(documents.id, id), eq(documents.organizationId, organizationId), inTrash(sight));

/**
 * Documents on which the person's level includes `needed`, for a list filtered by level: whose
 * folder (the top for one in no folder) gives it, and which, when limited, name the person with
 * it. Nothing to check for the Owner and Admins.
 */
export function allowing(sight: Sight, needed: FolderLevel): SQL | undefined {
  const { membershipId } = sight;
  const named =
    membershipId === undefined
      ? undefined
      : membershipId === null
        ? eq(documents.limited, false)
        : or(
            eq(documents.limited, false),
            names(
              membershipId,
              folderLevels.filter((level) => reaches(level, needed)),
            ),
          );
  return and(folderAllowing(sight, needed), named);
}

/** Documents whose folder (the top for one in no folder) gives the person the level `needed`. */
function folderAllowing(sight: Sight, needed: FolderLevel): SQL | undefined {
  const { atTop, except } = sight.reaching(needed);
  if (atTop) {
    return except.length === 0
      ? undefined
      : or(isNull(documents.folderId), notInArray(documents.folderId, except));
  }
  return except.length === 0 ? sql`false` : inArray(documents.folderId, except);
}

/**
 * The columns a single-document load reads for `sight` to work out the person's level on it
 * ({@link Sight.levelOn}): its folder, whether it is limited, and the level it names them with.
 */
export const documentAccessOf = (sight: Sight) => ({
  folderId: documents.folderId,
  limited: documents.limited,
  ownLevel:
    sight.membershipId === undefined || sight.membershipId === null
      ? sql<FolderLevel | null>`null`
      : sql<FolderLevel | null>`(select ${documentPeople.level} from ${documentPeople}
          where ${documentPeople.documentId} = ${documentId}
            and ${documentPeople.membershipId} = ${sight.membershipId})`,
});

/**
 * What `sight` needs to work out the person's level on one of the organization's documents in use
 * it sees, by a well-formed id ({@link documentAccessOf}), with its title, or `undefined` when
 * there is none.
 */
export async function seenDocumentAccess(
  db: Queryable,
  sight: Sight,
  organizationId: string,
  id: string,
) {
  const [found] = await db
    .select({ ...documentAccessOf(sight), title: documents.title })
    .from(documents)
    .where(documentInUse(sight, organizationId, id));
  return found;
}

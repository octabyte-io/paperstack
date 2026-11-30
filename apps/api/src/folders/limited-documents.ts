import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { Queryable, Transaction } from '../database/database.js';
import {
  documentPeople,
  documents,
  type FolderLevel,
  memberships,
  users,
} from '../database/schema/index.js';
import { inUse } from '../documents/document-in-use.js';
import type { Sight } from '../sight/sight.js';
import { byName, listedUser, nameableRoles } from './access-people.js';
import type { AccessTree } from './access-tree.js';

// The limited documents inside a folder, as its access sees them (see the ADR on a document's
// access only narrowing its folder's): trimmed with it, and listed so a change can say who loses
// which.

/** A to Z by document title ignoring case, ties by id. */
export const byTitle = [asc(sql`lower(${documents.title})`), asc(documents.id)];

/** Someone a trim took off a document: their user id and name, and the level they had there. */
interface TrimmedPerson {
  id: string;
  name: string;
  level: FolderLevel;
}

/** A document a trim took people off: its id and title, and those people, A to Z. */
export interface TrimmedDocument {
  id: string;
  title: string;
  people: TrimmedPerson[];
}

/**
 * Takes off the limited documents in the folders `folderIds`, in the trash or not, everyone who
 * can't see the folder each sits in as `tree` holds it, so a document's list only narrows its
 * folder's. Giving the folder back later gives nothing back. Run it under the organization's
 * folder lock, after a change to the tree or to access. Answers each document it took someone
 * off, A to Z by title, with who, for the change's audit entries.
 */
export async function trimDocumentsIn(
  tx: Transaction,
  tree: AccessTree,
  folderIds: readonly string[],
): Promise<TrimmedDocument[]> {
  if (folderIds.length === 0) return [];
  const rows = await tx
    .select({
      documentId: documentPeople.documentId,
      title: documents.title,
      membershipId: documentPeople.membershipId,
      userId: users.id,
      name: users.name,
      level: documentPeople.level,
      folderId: documents.folderId,
      role: memberships.role,
    })
    .from(documentPeople)
    .innerJoin(documents, eq(documents.id, documentPeople.documentId))
    .innerJoin(memberships, eq(memberships.id, documentPeople.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(inArray(documents.folderId, [...folderIds]))
    .orderBy(...byTitle, ...byName);
  const stray = rows.filter(
    ({ folderId, membershipId, role }) =>
      folderId !== null && !tree.sees(folderId, { membershipId, role }),
  );
  if (stray.length === 0) return [];
  await tx
    .delete(documentPeople)
    .where(
      or(
        ...stray.map(({ documentId, membershipId }) =>
          and(
            eq(documentPeople.documentId, documentId),
            eq(documentPeople.membershipId, membershipId),
          ),
        ),
      ),
    );
  const trimmed = new Map<string, TrimmedDocument>();
  for (const { documentId, title, userId, name, level } of stray) {
    const person = { id: userId, name, level };
    const listed = trimmed.get(documentId);
    if (listed) listed.people.push(person);
    else trimmed.set(documentId, { id: documentId, title, people: [person] });
  }
  return [...trimmed.values()];
}

/**
 * The limited documents in use in the folders `folderIds` that `sight` sees, A to Z by title, each
 * with its people with access (as saved), A to Z, leaving out the Owner and Admins (named before
 * they were made one).
 */
export async function limitedDocumentsIn(
  db: Queryable,
  folderIds: readonly string[],
  sight: Sight,
) {
  if (folderIds.length === 0) return [];
  const found = await db
    .select({ id: documents.id, title: documents.title })
    .from(documents)
    .where(
      and(inArray(documents.folderId, [...folderIds]), eq(documents.limited, true), inUse(sight)),
    )
    .orderBy(...byTitle);
  if (found.length === 0) return [];
  const people = await db
    .select({
      documentId: documentPeople.documentId,
      user: listedUser,
      level: documentPeople.level,
    })
    .from(documentPeople)
    .innerJoin(memberships, eq(memberships.id, documentPeople.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        inArray(
          documentPeople.documentId,
          found.map(({ id }) => id),
        ),
        inArray(memberships.role, [...nameableRoles]),
      ),
    )
    .orderBy(...byName);
  return found.map((document) => ({
    document,
    people: people
      .filter(({ documentId }) => documentId === document.id)
      .map(({ user, level }) => ({ user, level })),
  }));
}

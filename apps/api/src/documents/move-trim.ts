import { HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { type LosingDocument, ProblemException, problemContent } from '../api-pattern/problem.js';
import type { Transaction } from '../database/database.js';
import { documentPeople, documents, memberships, users } from '../database/schema/index.js';
import { AccessTree } from '../folders/access-tree.js';
import { byName, listedUser } from '../folders/access-people.js';
import { byTitle } from '../folders/limited-documents.js';
import { seesEverything } from '../sight/hidden-folders.js';
import type { Sight } from '../sight/sight.js';

const peopleWouldLoseAccess = (losingAccess: LosingDocument[]) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'people_would_lose_access',
    "Some people with access won't be able to see it there. Send it again with trimAccess to move anyway.",
    { members: { losingAccess } },
  );

/** Documents an endpoint's `409 people_would_lose_access` answer for a move that would trim a list. */
export const PeopleWouldLoseAccessResponse = () =>
  ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The move would take people off a limited document they could see; send it again with trimAccess to move anyway (people_would_lose_access)',
    content: problemContent,
  });

/**
 * What a move takes along: one document going into folder `to`, or a folder (with everything
 * inside it) going into folder `to`; `null` is the top.
 */
export type TrimmingMove =
  { document: string; to: string | null } | { folder: string; to: string | null };

/**
 * Refuses a move that would take people off the limited documents `move` takes along (see the ADR
 * on a document's access only narrowing its folder's). The move itself then trims each list to the
 * people who can see where it lands, so a move never lets more people see it; levels above what
 * the new place gives are capped on every check, not rewritten. Moving back restores nobody, and
 * an emptied list stays limited. Unless `trimAccess`, a move that would take someone off a
 * document they can see now (never counting the Owner, Admins or deactivated people) is refused
 * with `409 people_would_lose_access`, listing each such document in use that `sight` sees: with
 * the people for a mover with Manage access on it, else only that someone would; documents hidden
 * from the mover are trimmed silently and never named. Run it under the organization's folder
 * lock, before the move is written, after every other check; answers the folder tree as read
 * before the move.
 */
export async function refuseTrimming(
  tx: Transaction,
  organizationId: string,
  sight: Sight,
  move: TrimmingMove,
  trimAccess: boolean,
): Promise<AccessTree> {
  const tree = await AccessTree.read(tx, organizationId);
  if (trimAccess) return tree;
  const taken =
    'document' in move
      ? eq(documents.id, move.document)
      : inArray(documents.folderId, tree.idsInside(move.folder));
  const rows = await tx
    .select({
      id: documents.id,
      title: documents.title,
      folderId: documents.folderId,
      membershipId: documentPeople.membershipId,
      level: documentPeople.level,
      role: memberships.role,
      user: listedUser,
    })
    .from(documents)
    .innerJoin(documentPeople, eq(documentPeople.documentId, documents.id))
    .innerJoin(memberships, eq(memberships.id, documentPeople.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(documents.organizationId, organizationId),
        eq(documents.limited, true),
        isNull(documents.deletedAt),
        taken,
      ),
    )
    .orderBy(...byTitle, ...byName);
  const after = 'folder' in move ? tree.movedTo(move.folder, move.to) : tree;
  const moverLevels = new Map(
    rows.filter((row) => row.membershipId === sight.membershipId).map((row) => [row.id, row.level]),
  );
  const losing = new Map<string, LosingDocument>();
  for (const row of rows) {
    const { id, title, folderId } = row;
    const landsIn = 'document' in move ? move.to : folderId;
    // Only someone who sees it now counts; deactivated people are trimmed without a warning.
    const counts =
      !seesEverything(row.role) &&
      !row.user.deactivated &&
      (folderId === null || tree.sees(folderId, row));
    if (!counts || landsIn === null || after.sees(landsIn, row)) continue;
    const level = sight.levelOn({ folderId, limited: true, ownLevel: moverLevels.get(id) ?? null });
    if (level === undefined) continue;
    const listed = losing.get(id);
    const { user } = row;
    if (level !== 'manage') losing.set(id, { id, title, someone: true });
    else if (listed && 'people' in listed) listed.people.push(user);
    else losing.set(id, { id, title, people: [user] });
  }
  if (losing.size > 0) throw peopleWouldLoseAccess([...losing.values()]);
  return tree;
}

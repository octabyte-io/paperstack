import { HttpStatus } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import type { Queryable } from '../database/database.js';
import { memberships, users } from '../database/schema/index.js';
import { isUserId, userNotFound } from '../fields/user-values.js';
import { type SightPerson, seesEverything } from '../sight/hidden-folders.js';

// The people a folder's or a document's access can name: the organization's Members and Viewers.

export const deactivated = ({ id, name }: { id: string; name: string }) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'user_deactivated',
    `${name} is deactivated and can't be added.`,
    { members: { user: { id, name, deactivated: true } } },
  );

const alwaysEveryLevel = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'always_every_level',
    'The Owner and Admins always have every level.',
  );

/**
 * The roles a folder or document may name: the Owner and Admins always hold every level
 * everywhere.
 */
export const nameableRoles = ['member', 'viewer'] as const;

/** The user as a list shows them, and whether their membership is deactivated. */
export const listedUser = {
  id: users.id,
  name: users.name,
  deactivated: sql<boolean>`${memberships.deactivatedAt} is not null`,
};

/** A to Z by name ignoring case, ties by id. */
export const byName = [asc(sql`lower(${users.name})`), asc(users.id)];

/** The Members and Viewers of the organization, deactivated or not, with their roles, A to Z. */
export function membersOf(db: Queryable, organizationId: string) {
  return db
    .select({ membershipId: memberships.id, role: memberships.role, user: listedUser })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        inArray(memberships.role, [...nameableRoles]),
      ),
    )
    .orderBy(...byName);
}

/**
 * The membership of user `userId` in the organization, deactivated or not (and which), with its
 * role and the user's name, when a folder or document may name them. A malformed id, an unknown
 * user and one who isn't in the organization (invited only, or of another) answer
 * `404 user_not_found`; the Owner and Admins, who always hold every level,
 * `409 always_every_level`.
 */
export async function nameable(
  db: Queryable,
  organizationId: string,
  userId: string,
): Promise<SightPerson & { name: string; deactivated: boolean }> {
  if (!isUserId(userId)) throw userNotFound();
  const [found] = await db
    .select({
      membershipId: memberships.id,
      role: memberships.role,
      name: users.name,
      deactivated: listedUser.deactivated,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.userId, userId), eq(memberships.organizationId, organizationId)));
  if (!found) throw userNotFound();
  if (seesEverything(found.role)) throw alwaysEveryLevel();
  return found;
}

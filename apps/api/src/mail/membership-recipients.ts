import { eq, inArray } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import { memberships, organizations, users } from '../database/schema/index.js';
import type { Recipient } from './recipient.js';

/** Who an email to each of the memberships `membershipIds` goes to, by membership id. */
export async function membershipRecipients(
  db: Queryable,
  membershipIds: readonly string[],
): Promise<Map<string, Recipient>> {
  if (membershipIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: memberships.id,
      userId: users.id,
      email: users.email,
      organizationName: organizations.name,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(inArray(memberships.id, [...new Set(membershipIds)]));
  return new Map(rows.map(({ id, ...recipient }) => [id, recipient]));
}

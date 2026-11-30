import { and, eq, gt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Transaction } from '../database/database.js';
import { linkHash, newLinkToken } from '../database/link-token.js';
import { memberships, organizations, passwordResets, users } from '../database/schema/index.js';
import type { Recipient } from '../mail/recipient.js';
import { membershipIsActive } from '../sessions/active-membership.js';

// The reset links themselves, as plain functions over the database so both the api and the
// server's rescue command make them the same way.

/** A reset link works for 1 hour after it is made. */
const resetLinkLifetime = 60 * 60 * 1000;

/** A user as a reset link request finds them. */
export interface ResetLinkUser extends Pick<Recipient, 'email' | 'organizationName'> {
  id: string;
  name: string;
  organizationId: string;
  /**
   * Whether the user may still use the organization: only an active user gets a reset link that
   * works. The one place reset links decide that.
   */
  active: boolean;
}

/** The user with `email`, matched ignoring case, or nothing when no user with a membership has it. */
export async function findResetLinkUser(
  db: NodePgDatabase,
  email: string,
): Promise<ResetLinkUser | undefined> {
  const [found] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      organizationId: organizations.id,
      organizationName: organizations.name,
      active: sql<boolean>`${membershipIsActive}`,
    })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(sql`lower(${users.email}) = lower(${email.trim()})`)
    .limit(1);
  return found;
}

/**
 * Makes a new reset link for user `userId`, working for 1 hour from `now`, and answers its token.
 * Any older link of theirs stops working. Nothing else changes: the password and sessions stay
 * until the link is used.
 */
export async function makeResetLink(
  db: NodePgDatabase | Transaction,
  userId: string,
  now: Date,
): Promise<string> {
  const { token, hash } = newLinkToken();
  const row = {
    linkHash: hash,
    createdAt: now,
    expiresAt: new Date(now.getTime() + resetLinkLifetime),
  };
  await db
    .insert(passwordResets)
    .values({ userId, ...row })
    .onConflictDoUpdate({ target: passwordResets.userId, set: row });
  return token;
}

/** The user a live reset link is for. */
export interface ResetLinkOwner extends Recipient {
  userId: string;
  name: string;
  organizationId: string;
}

/**
 * The user the reset link with `token` is for, while it is live at `now`; nothing when the link is
 * dead: no such link (made up, used or replaced), expired, or its user isn't active. All alike.
 * With `lock`, inside a transaction, the link's row stays locked until the transaction ends.
 */
export async function findLiveResetLink(
  db: NodePgDatabase | Transaction,
  token: string,
  now: Date,
  { lock = false }: { lock?: boolean } = {},
): Promise<ResetLinkOwner | undefined> {
  const query = db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      organizationId: organizations.id,
      organizationName: organizations.name,
    })
    .from(passwordResets)
    .innerJoin(users, eq(users.id, passwordResets.userId))
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(passwordResets.linkHash, linkHash(token)),
        gt(passwordResets.expiresAt, now),
        membershipIsActive,
      ),
    )
    .limit(1);
  const [found] = await (lock ? query.for('update', { of: passwordResets }) : query);
  return found;
}

/** The address of the reset link with `token`, on the public address `publicUrl`. */
export const resetLinkAddress = (publicUrl: string, token: string) =>
  `${publicUrl}/reset-password#${token}`;

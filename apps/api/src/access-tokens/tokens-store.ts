import { and, eq, gt, isNull, type SQL } from 'drizzle-orm';
import type { NewAuditEntry } from '../audit/recorder.js';
import type { Transaction } from '../database/database.js';
import { accessTokens, memberships, type MembershipRole } from '../database/schema/index.js';
import { type Scope, scopesAmong } from '../roles/scopes.js';
import type { SignedInContext } from '../sessions/signed-in.js';

// What every part of the api that reads or ends working access tokens shares: what "working"
// means, the membership lock that keeps a token being made from slipping past, the one revoke
// update, and how a token's audit entries name it.

/** Who a token is revoked by, named as they are now and with the role they have in its organization. */
export interface RevokedBy {
  userId: string;
  name: string;
  role: MembershipRole;
}

/** The caller, as who revokes a token. */
export const revokedBy = ({
  user,
  membership,
}: Pick<SignedInContext, 'user' | 'membership'>): RevokedBy => ({
  userId: user.id,
  name: user.name,
  role: membership.role,
});

/** The user a token belongs to (its holder), as its audit entries name them. */
export interface TokenHolder {
  userId: string;
  name: string;
}

/** A token as its audit entries name it. */
export interface NamedToken {
  id: string;
  name: string;
  hint: string;
  scopes: readonly string[];
  expiresAt: Date;
}

/** Whether a token is still working at `now`: neither revoked nor expired. */
export const workingAt = (now: Date): SQL | undefined =>
  and(isNull(accessTokens.revokedAt), gt(accessTokens.expiresAt, now));

/** Locks the membership's row, so a token of it being made or renamed meanwhile waits. */
async function lockMembership(tx: Transaction, membershipId: string): Promise<void> {
  await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(eq(memberships.id, membershipId))
    .for('update');
}

/**
 * The membership's working tokens at `now`, once its row is locked: so two makings or renamings at
 * once can't both pass the name and limit checks.
 */
export async function workingTokensLocked(tx: Transaction, membershipId: string, now: Date) {
  await lockMembership(tx, membershipId);
  return tx
    .select({ id: accessTokens.id, name: accessTokens.name })
    .from(accessTokens)
    .where(and(eq(accessTokens.membershipId, membershipId), workingAt(now)));
}

/**
 * Revokes the working tokens `which` at `now`, saving `by` as who did, and answers them, oldest
 * made first. Ended tokens are left as they are. Writes no audit entry.
 */
export async function revokeWorking(
  tx: Transaction,
  which: SQL | undefined,
  by: RevokedBy,
  now: Date,
): Promise<NamedToken[]> {
  const revoked = await tx
    .update(accessTokens)
    .set({
      revokedAt: now,
      revokedByUserId: by.userId,
      revokedByName: by.name,
      revokedByRole: by.role,
    })
    .where(and(which, workingAt(now)))
    .returning({
      id: accessTokens.id,
      name: accessTokens.name,
      hint: accessTokens.hint,
      scopes: accessTokens.scopes,
      expiresAt: accessTokens.expiresAt,
      createdAt: accessTokens.createdAt,
    });
  return revoked
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    .map(({ id, name, hint, scopes, expiresAt }) => ({ id, name, hint, scopes, expiresAt }));
}

/**
 * Revokes every working token of the membership `membershipId` at `now`, saving `by` as who did,
 * and answers them, oldest made first. Locks the membership's row first, so a token being made
 * at that moment waits and can't slip past. Writes no audit entry: the change that ends them
 * starts one per token ({@link tokenRevokedEntry}).
 */
export async function endWorkingTokens(
  tx: Transaction,
  membershipId: string,
  by: RevokedBy,
  now: Date,
): Promise<NamedToken[]> {
  await lockMembership(tx, membershipId);
  return revokeWorking(tx, eq(accessTokens.membershipId, membershipId), by, now);
}

/** What every entry about `token` of `holder` details: whose it is, its hint, scopes and expiry. */
export const tokenDetails = (
  token: NamedToken,
  holder: TokenHolder,
): { person: string; userId: string; hint: string; scopes: Scope[]; expiresAt: string } => ({
  person: holder.name,
  userId: holder.userId,
  hint: token.hint,
  scopes: scopesAmong(token.scopes),
  expiresAt: token.expiresAt.toISOString(),
});

/** The `access_token.revoked` entry for `token` of `holder`. */
export const tokenRevokedEntry = (token: NamedToken, holder: TokenHolder): NewAuditEntry => ({
  activity: 'access_token.revoked',
  subject: { kind: 'access_token', id: token.id, name: token.name },
  details: tokenDetails(token, holder),
});

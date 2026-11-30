import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, getTableColumns } from 'drizzle-orm';
import { z } from 'zod';
import { createdOrder, type ListQuery, positionOf, toPage } from '../api-pattern/list-page.js';
import type { FieldError } from '../api-pattern/problem.js';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { Database } from '../database/database.js';
import { linkHash } from '../database/link-token.js';
import { accessTokens } from '../database/schema/index.js';
import { CurrentPassword } from '../passwords/current-password.js';
import { scopesAmong, scopesRoleMayPick } from '../roles/scopes.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type {
  AccessToken,
  AccessTokenPage,
  MakeAccessTokenInput,
  NewAccessToken,
  RenameAccessTokenInput,
} from './access-tokens.schemas.js';
import { hintOf, makeToken } from './token-format.js';
import {
  revokedBy,
  revokeWorking,
  tokenDetails,
  tokenRevokedEntry,
  workingTokensLocked,
} from './tokens-store.js';

/** Most working tokens one person may have in one organization. */
const mostWorking = 50;

/** Longest a token may last, from when it is made. */
const longestLife = 365 * day;

const nameTaken = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'access_token_name_taken',
    'You already have a token named this.',
  );

const limitReached = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'access_token_limit_reached',
    `You already have ${String(mostWorking)} working access tokens. Revoke one you no longer use first.`,
  );

export const notFound = () =>
  new ProblemException(HttpStatus.NOT_FOUND, 'access_token_not_found', 'No such access token.');

/** A token's id as the path carries it; any other value is not found, so ids can't be probed. */
export const TokenId = z.uuid();

/** Whether a working token other than `except` has `name`, ignoring case. */
function nameIsTaken(working: { id: string; name: string }[], name: string, except?: string) {
  const lowerName = name.toLowerCase();
  return working.some((token) => token.id !== except && token.name.toLowerCase() === lowerName);
}

/** A token as its lists show it, at `now`. */
export function toAccessToken(row: typeof accessTokens.$inferSelect, now: Date): AccessToken {
  const ended = row.revokedAt ? 'revoked' : row.expiresAt <= now ? 'expired' : undefined;
  return {
    id: row.id,
    name: row.name,
    hint: row.hint,
    scopes: scopesAmong(row.scopes),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    lastUsedIp: row.lastUsedIp,
    lastUsedProgram: row.lastUsedProgram,
    status: ended ?? 'working',
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokedBy:
      row.revokedByName !== null && row.revokedByRole !== null
        ? { name: row.revokedByName, role: row.revokedByRole }
        : null,
  };
}

/** A person's own access tokens in the organization they are signed in to. */
@Injectable()
export class AccessTokensService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly currentPassword: CurrentPassword,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * Makes an access token for the caller's membership and answers it with the token itself, which
   * is never kept: only its SHA-256 hash and hint are. Scopes the caller's role can't pick and an
   * `until` that isn't in the next 365 days are refused before the current password is checked.
   * Together, while no other token of the membership is being made: refuses a name one of their
   * working tokens has (ignoring case) or a 51st working token, saves it and records
   * `access_token.created`.
   */
  async make(signedIn: SignedInContext, input: MakeAccessTokenInput): Promise<NewAccessToken> {
    const { user, membership } = signedIn;
    const now = this.clock.now();
    const expiresAt =
      'days' in input.expiry
        ? new Date(now.getTime() + input.expiry.days * day)
        : new Date(input.expiry.until);
    const errors = [...this.scopeErrors(signedIn, input), ...expiryErrors(input, expiresAt, now)];
    if (errors.length > 0) throw validationFailed(errors);
    await this.currentPassword.check(user, input.currentPassword);
    const token = makeToken();
    return this.database.db.transaction(async (tx) => {
      const working = await workingTokensLocked(tx, membership.id, now);
      if (nameIsTaken(working, input.name)) throw nameTaken();
      if (working.length >= mostWorking) throw limitReached();
      const [saved] = await tx
        .insert(accessTokens)
        .values({
          membershipId: membership.id,
          name: input.name,
          scopes: scopesAmong(input.scopes),
          tokenHash: linkHash(token),
          hint: hintOf(token),
          createdAt: now,
          expiresAt,
        })
        .returning();
      if (!saved) throw new Error('Saving an access token returned no row');
      await this.audit.record(tx, signedIn, {
        activity: 'access_token.created',
        subject: { kind: 'access_token', id: saved.id, name: saved.name },
        details: tokenDetails(saved, { userId: user.id, name: user.name }),
      });
      return { ...toAccessToken(saved, now), token };
    });
  }

  /**
   * One page of the caller's own tokens in the organization they are signed in to, newest made
   * first (then by id), working and ended alike until they are swept.
   */
  async list(signedIn: SignedInContext, { cursor, limit }: ListQuery): Promise<AccessTokenPage> {
    const page = createdOrder(accessTokens, 'desc', cursor);
    const rows = await this.database.db
      .select({ ...getTableColumns(accessTokens), position: positionOf(accessTokens.createdAt) })
      .from(accessTokens)
      .where(and(eq(accessTokens.membershipId, signedIn.membership.id), page.after))
      .orderBy(...page.order)
      .limit(limit + 1);
    const now = this.clock.now();
    return toPage(rows, limit, (row) => toAccessToken(row, now));
  }

  /**
   * Renames one of the caller's working tokens and answers it as its lists show it. Together,
   * while no other token of the membership is being made or renamed: refuses a name another of
   * their working tokens has (ignoring case), saves it and records `access_token.renamed` (old →
   * new name). An ended token, someone else's, a missing one or a malformed id is not found.
   */
  async rename(
    signedIn: SignedInContext,
    id: string,
    input: RenameAccessTokenInput,
  ): Promise<AccessToken> {
    const { user, membership } = signedIn;
    if (!TokenId.safeParse(id).success) throw notFound();
    const now = this.clock.now();
    return this.database.db.transaction(async (tx) => {
      const working = await workingTokensLocked(tx, membership.id, now);
      const token = working.find((one) => one.id === id);
      if (!token) throw notFound();
      if (nameIsTaken(working, input.name, id)) throw nameTaken();
      const [saved] = await tx
        .update(accessTokens)
        .set({ name: input.name })
        .where(eq(accessTokens.id, id))
        .returning();
      if (!saved) throw notFound();
      if (saved.name !== token.name) {
        await this.audit.record(tx, signedIn, {
          activity: 'access_token.renamed',
          subject: { kind: 'access_token', id, name: saved.name },
          details: {
            ...tokenDetails(saved, { userId: user.id, name: user.name }),
            name: { from: token.name, to: saved.name },
          },
        });
      }
      return toAccessToken(saved, now);
    });
  }

  /**
   * Revokes one of the caller's tokens for good: from now on it is refused like any bad token.
   * Saves when and by whom (named and with the role they have now) and records
   * `access_token.revoked`, the caller as doer. A token that has already ended is left as it is,
   * writing nothing; someone else's, a missing one or a malformed id is not found.
   */
  async revoke(signedIn: SignedInContext, id: string): Promise<void> {
    const { user, membership } = signedIn;
    if (!TokenId.safeParse(id).success) throw notFound();
    const now = this.clock.now();
    await this.database.db.transaction(async (tx) => {
      const ours = and(eq(accessTokens.id, id), eq(accessTokens.membershipId, membership.id));
      const [revoked] = await revokeWorking(tx, ours, revokedBy(signedIn), now);
      if (revoked) {
        await this.audit.record(
          tx,
          signedIn,
          tokenRevokedEntry(revoked, { userId: user.id, name: user.name }),
        );
        return;
      }
      const [ended] = await tx.select({ id: accessTokens.id }).from(accessTokens).where(ours);
      if (!ended) throw notFound();
    });
  }

  /** The picked scopes the caller's role can't put on a token, as a field error. */
  private scopeErrors(signedIn: SignedInContext, input: MakeAccessTokenInput): FieldError[] {
    const mayPick = scopesRoleMayPick(signedIn.membership.role);
    const blocked = input.scopes.filter((scope) => !mayPick.includes(scope));
    if (blocked.length === 0) return [];
    return [{ field: 'scopes', message: `Your role can't pick ${blocked.join(', ')}.` }];
  }
}

/** A date of the caller's own that isn't in the future or is over 365 days away, as a field error. */
function expiryErrors(input: MakeAccessTokenInput, expiresAt: Date, now: Date): FieldError[] {
  if ('days' in input.expiry) return [];
  const field = 'expiry.until';
  if (expiresAt <= now) return [{ field, message: 'Must be in the future.' }];
  if (expiresAt.getTime() - now.getTime() > longestLife) {
    return [{ field, message: 'Must be at most 365 days away.' }];
  }
  return [];
}

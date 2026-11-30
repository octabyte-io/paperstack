import { Injectable } from '@nestjs/common';
import { and, eq, isNull, lte, or } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { linkHash } from '../database/link-token.js';
import { accessTokens, memberships, users } from '../database/schema/index.js';
import { type Scope, scopesAmong } from '../roles/scopes.js';
import { membershipIsActive } from '../sessions/active-membership.js';
import { signedInColumns } from '../sessions/signed-in-columns.js';
import type { CallingToken, RequestOrigin, SignedInContext } from '../sessions/signed-in.js';
import { looksValid } from './token-format.js';
import { workingAt } from './tokens-store.js';

/** A working access token: whose it is, how it is named, and the scopes it holds. */
export interface FoundToken {
  signedIn: Pick<SignedInContext, 'user' | 'membership'>;
  accessToken: CallingToken;
  scopes: Scope[];
}

/** How long a token's last use stands before a call writes it again. */
const lastUseStands = 10 * 60 * 1000;

/** The longest program name kept from a user agent. */
const programLength = 50;

/**
 * The program a user agent names: its first product's name, such as `curl` from `curl/8.5.0`,
 * cut to {@link programLength}; nothing when there is no user agent.
 */
function programOf(userAgent: string | null): string | null {
  const [product] = (userAgent ?? '').trim().split(/[/\s]/u);
  return product ? product.slice(0, programLength) : null;
}

/** Finds who a script calls as from the access token it sent; only the signed-in guard asks. */
@Injectable()
export class AccessTokenFinder {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  /**
   * The working token `token` names, or nothing: one that fails the format check is turned away
   * without any lookup; otherwise one lookup by its hash also requires it not revoked, not expired
   * and its membership active.
   */
  async find(token: string): Promise<FoundToken | undefined> {
    if (!looksValid(token)) return undefined;
    const [found] = await this.database.db
      .select({
        ...signedInColumns,
        accessToken: { id: accessTokens.id, name: accessTokens.name, hint: accessTokens.hint },
        scopes: accessTokens.scopes,
      })
      .from(accessTokens)
      .innerJoin(memberships, eq(memberships.id, accessTokens.membershipId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(accessTokens.tokenHash, linkHash(token)),
          workingAt(this.clock.now()),
          membershipIsActive,
        ),
      )
      .limit(1);
    if (!found) return undefined;
    const { user, membership, accessToken, scopes } = found;
    return { signedIn: { user, membership }, accessToken, scopes: scopesAmong(scopes) };
  }

  /**
   * Notes that the working token `id` was just used, from `origin`: when, from which IP and which
   * program. Written at most once every 10 minutes per token, by one guarded update, so calls
   * arriving together don't all write.
   */
  async noteUse(id: string, origin: RequestOrigin): Promise<void> {
    const now = this.clock.now();
    await this.database.db
      .update(accessTokens)
      .set({ lastUsedAt: now, lastUsedIp: origin.ip, lastUsedProgram: programOf(origin.userAgent) })
      .where(
        and(
          eq(accessTokens.id, id),
          or(
            isNull(accessTokens.lastUsedAt),
            lte(accessTokens.lastUsedAt, new Date(now.getTime() - lastUseStands)),
          ),
        ),
      );
  }
}

import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, getTableColumns, inArray, type SQL } from 'drizzle-orm';
import { createdOrder, positionOf, toPage } from '../api-pattern/list-page.js';
import { ProblemException } from '../api-pattern/problem.js';
import { personSubject } from '../audit/person.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import { accessTokens, memberships, organizations, users } from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { notFound, TokenId, toAccessToken } from './access-tokens.service.js';
import type {
  OrganizationAccessTokenPage,
  OrganizationAccessTokensQuery,
} from './access-tokens.schemas.js';
import { MembershipId } from '../memberships/memberships.schemas.js';
import { TokenRevokedNotice } from './token-revoked-notice.js';
import { type NamedToken, revokedBy, revokeWorking, tokenRevokedEntry } from './tokens-store.js';

const membershipNotFound = () =>
  new ProblemException(HttpStatus.NOT_FOUND, 'membership_not_found', 'No such person on the team.');

/** A token's holder as revoking it needs them: their user, and their organization's name. */
const holderColumns = {
  userId: users.id,
  name: users.name,
  email: users.email,
  organizationName: organizations.name,
};

type Holder = { userId: string; name: string; email: string; organizationName: string };

/**
 * Every access token in an organization, for its Owner and Admins: listing them (never the
 * secret) and revoking any of them, one at a time or all of one person's at once. The token's user
 * is emailed when someone else revokes theirs.
 */
@Injectable()
export class OrganizationAccessTokensService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly audit: AuditRecorder,
    private readonly notice: TokenRevokedNotice,
  ) {}

  /**
   * One page of every token in the caller's organization (only `person`'s when given), newest made
   * first (then by id), working and ended alike until they are swept, each with whose it is.
   */
  async list(
    signedIn: SignedInContext,
    { person, cursor, limit }: OrganizationAccessTokensQuery,
  ): Promise<OrganizationAccessTokenPage> {
    const page = createdOrder(accessTokens, 'desc', cursor);
    const rows = await this.database.db
      .select({
        ...getTableColumns(accessTokens),
        position: positionOf(accessTokens.createdAt),
        personName: users.name,
        personEmail: users.email,
      })
      .from(accessTokens)
      .innerJoin(memberships, eq(memberships.id, accessTokens.membershipId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.organizationId, signedIn.membership.organizationId),
          person === undefined ? undefined : eq(accessTokens.membershipId, person),
          page.after,
        ),
      )
      .orderBy(...page.order)
      .limit(limit + 1);
    const now = this.clock.now();
    return toPage(rows, limit, (row) => ({
      ...toAccessToken(row, now),
      person: { membershipId: row.membershipId, name: row.personName, email: row.personEmail },
    }));
  }

  /**
   * Revokes any token in the caller's organization for good, the Owner's included, and records
   * `access_token.revoked` with the caller as doer and the token's user in the details. A token
   * that has already ended is left as it is, writing nothing; one of another organization, a
   * missing one or a malformed id is not found. Emails the token's user unless it is the caller.
   */
  async revoke(signedIn: SignedInContext, id: string): Promise<void> {
    if (!TokenId.safeParse(id).success) throw notFound();
    const now = this.clock.now();
    const done = await this.database.db.transaction(async (tx) => {
      const [holder] = await this.holdersOf(tx, signedIn, eq(accessTokens.id, id));
      if (!holder) throw notFound();
      const revoked = await this.revokeInOrganization(tx, signedIn, eq(accessTokens.id, id), now);
      if (revoked.length > 0) {
        await this.audit.record(
          tx,
          signedIn,
          revoked.map((token) => tokenRevokedEntry(token, holder)),
        );
      }
      return { holder, revoked };
    });
    this.tellHolder(signedIn, done.holder, done.revoked, now);
  }

  /**
   * Revokes every working token of the caller's organization's membership `person` and records one
   * `access_token.all_revoked` (the person as subject) starting one `access_token.revoked` per
   * token. With no working tokens it changes and records nothing. A malformed, unknown or other
   * organization's membership is not found. Emails the person one list of every token, unless they
   * are the caller.
   */
  async revokeAll(signedIn: SignedInContext, person: string): Promise<void> {
    if (!MembershipId.safeParse(person).success) throw membershipNotFound();
    const now = this.clock.now();
    const done = await this.database.db.transaction(async (tx) => {
      const [holder] = await tx
        .select(holderColumns)
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .where(
          and(
            eq(memberships.id, person),
            eq(memberships.organizationId, signedIn.membership.organizationId),
          ),
        );
      if (!holder) throw membershipNotFound();
      const revoked = await this.revokeInOrganization(
        tx,
        signedIn,
        eq(accessTokens.membershipId, person),
        now,
      );
      if (revoked.length > 0) {
        await this.audit.record(tx, signedIn, {
          activity: 'access_token.all_revoked',
          subject: personSubject({ id: holder.userId, name: holder.name }),
          details: { count: revoked.length },
          started: revoked.map((token) => tokenRevokedEntry(token, holder)),
        });
      }
      return { holder, revoked };
    });
    this.tellHolder(signedIn, done.holder, done.revoked, now);
  }

  /** The holders (with their organization's name) of the caller's organization's tokens `which`. */
  private holdersOf(tx: Transaction, signedIn: SignedInContext, which: SQL): Promise<Holder[]> {
    return tx
      .select(holderColumns)
      .from(accessTokens)
      .innerJoin(memberships, eq(memberships.id, accessTokens.membershipId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(and(which, eq(memberships.organizationId, signedIn.membership.organizationId)));
  }

  /**
   * Revokes the working tokens `which` of the caller's organization, saving when and by whom
   * (named and with the role they have now), and answers them.
   */
  private revokeInOrganization(
    tx: Transaction,
    signedIn: SignedInContext,
    which: SQL,
    now: Date,
  ): Promise<NamedToken[]> {
    const inOrganization = tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(eq(memberships.organizationId, signedIn.membership.organizationId));
    return revokeWorking(
      tx,
      and(which, inArray(accessTokens.membershipId, inOrganization)),
      revokedBy(signedIn),
      now,
    );
  }

  /** Emails `holder` the tokens just revoked, unless there are none or they revoked them themselves. */
  private tellHolder(
    signedIn: SignedInContext,
    holder: Holder,
    revoked: readonly NamedToken[],
    now: Date,
  ): void {
    if (revoked.length === 0 || holder.userId === signedIn.user.id) return;
    this.notice.sendAfterReply(
      { userId: holder.userId, email: holder.email, organizationName: holder.organizationName },
      revoked,
      revokedBy(signedIn),
      now,
    );
  }
}

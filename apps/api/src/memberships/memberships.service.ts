import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, isNotNull, type SQL } from 'drizzle-orm';
import { endWorkingTokens, revokedBy, tokenRevokedEntry } from '../access-tokens/tokens-store.js';
import { createdOrder, type ListQuery, positionOf, toPage } from '../api-pattern/list-page.js';
import { ProblemException } from '../api-pattern/problem.js';
import type { Activity } from '../audit/activities.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import { memberships, type MembershipRole, users } from '../database/schema/index.js';
import { ExportWithdrawal, nothingWithdrawn } from '../exports/export-rights.js';
import { roleHolds } from '../roles/actions.js';
import { membershipIsActive } from '../sessions/active-membership.js';
import { SessionsService } from '../sessions/sessions.service.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import {
  type ChangeRoleInput,
  MembershipId,
  type MembershipPage,
  type MembershipSummary,
  type RoleChange,
} from './memberships.schemas.js';

/** A membership and its user, as read from the database. */
interface SummaryRow {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: MembershipRole;
  joinedAt: Date;
  lastSignedInAt: Date | null;
  deactivatedAt: Date | null;
}

const toSummary = (row: SummaryRow): MembershipSummary => ({
  id: row.id,
  userId: row.userId,
  name: row.name,
  email: row.email,
  role: row.role,
  joinedAt: row.joinedAt.toISOString(),
  lastSignedInAt: row.lastSignedInAt?.toISOString() ?? null,
  deactivatedAt: row.deactivatedAt?.toISOString() ?? null,
});

/** The columns of a {@link SummaryRow}. */
const summaryColumns = {
  id: memberships.id,
  userId: users.id,
  name: users.name,
  email: users.email,
  role: memberships.role,
  joinedAt: memberships.createdAt,
  lastSignedInAt: users.lastSignedInAt,
  deactivatedAt: memberships.deactivatedAt,
};

/** One answer for an id that is malformed, unknown or another organization's, so ids can't be probed. */
const membershipNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'membership_not_found',
    'No such membership on the team.',
  );

/** How each action words that the Owner is out of its reach. */
const ownerProtectedDetail = {
  changeRole: "The owner's role can't be changed.",
  deactivate: "The owner can't be deactivated.",
} as const;

/** The Owner is out of reach of `action`. */
const ownerProtected = (action: keyof typeof ownerProtectedDetail) =>
  new ProblemException(HttpStatus.FORBIDDEN, 'owner_protected', ownerProtectedDetail[action]);

const ownRole = () =>
  new ProblemException(HttpStatus.FORBIDDEN, 'own_role', "You can't change your own role.");

const ownMembership = () =>
  new ProblemException(HttpStatus.FORBIDDEN, 'own_membership', "You can't deactivate yourself.");

/** A membership being changed: its role, and its person as audit entries name them. */
interface Target {
  role: MembershipRole;
  userId: string;
  name: string;
}

/**
 * An audit entry about a membership: it happened to its person. Its event (passed next to it)
 * points at the membership and names the person by user id only.
 */
const personEntry = <A extends Activity>(
  activity: A,
  target: Target,
  details: Record<string, unknown>,
) => ({
  activity,
  subject: { kind: 'person' as const, id: target.userId, name: target.name },
  details,
});

/** The people on an organization's team. */
@Injectable()
export class MembershipsService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly sessions: SessionsService,
    private readonly audit: AuditRecorder,
    private readonly exports: ExportWithdrawal,
  ) {}

  /**
   * One page of an organization's people, oldest joined first (`created_at`, then `id`), so the
   * owner leads. Reads one row more than asked to learn whether a next page exists.
   */
  async list(organizationId: string, query: ListQuery): Promise<MembershipPage> {
    const { cursor, limit } = query;
    const page = createdOrder(memberships, 'asc', cursor);
    const rows = await this.database.db
      .select({ ...summaryColumns, position: positionOf(memberships.createdAt) })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.organizationId, organizationId), page.after))
      .orderBy(...page.order)
      .limit(limit + 1);
    return toPage(rows, limit, toSummary);
  }

  /**
   * Gives the caller's organization's membership `id` the role `input.role`; the same role again is
   * a harmless change that records nothing. The Owner's role never changes (`403 owner_protected`,
   * checked first, so it also answers the Owner asking about themself), nor does the caller's own
   * (`403 own_role`). A malformed, unknown or other organization's id answers
   * `404 membership_not_found`. Applies on the user's next request: the signed-in guard reads the
   * role fresh every time. An Owner or Admin made Member or Viewer loses their whole-organization
   * exports in the same transaction: cancelled, and the ready ones then deleted with their ZIPs.
   */
  async changeRole(
    signedIn: SignedInContext,
    id: string,
    input: ChangeRoleInput,
  ): Promise<RoleChange> {
    const withdrawn = await this.database.db.transaction(async (tx) => {
      const { inOrganization, target } = await this.target(tx, signedIn, id);
      if (target.role === 'owner') throw ownerProtected('changeRole');
      if (id === signedIn.membership.id) throw ownRole();
      if (target.role !== input.role) {
        await tx
          .update(memberships)
          .set({ role: input.role, updatedAt: this.clock.now() })
          .where(inOrganization);
        await this.audit.record(tx, signedIn, {
          ...personEntry('membership.role_changed', target, {
            role: { from: target.role, to: input.role },
          }),
          event: {
            userId: target.userId,
            changes: { role: { from: target.role, to: input.role } },
          },
        });
      }
      const losesOrganization =
        roleHolds(target.role, 'organization.export') &&
        !roleHolds(input.role, 'organization.export');
      return losesOrganization ? this.exports.withdraw(tx, id, 'organization') : nothingWithdrawn;
    });
    await this.exports.clearUp(withdrawn);
    return { id, role: input.role };
  }

  /**
   * Deactivates the caller's organization's membership `id` and answers its team-list row: stamps
   * `deactivated_at` (only if still empty, so a repeat keeps the first date and records nothing),
   * revokes every working access token of the membership for good (each `access_token.revoked`
   * entry started by the `membership.deactivated` one, the caller saved as who revoked it) and
   * ends every session of the user, in one transaction, which also cancels every export of theirs
   * (the ready ones are then deleted with their ZIPs). The Owner is never deactivated
   * (`403 owner_protected`, checked first), nor is the caller (`403 own_membership`). A malformed,
   * unknown or other organization's id answers `404 membership_not_found`.
   */
  async deactivate(signedIn: SignedInContext, id: string): Promise<MembershipSummary> {
    const { summary, withdrawn } = await this.database.db.transaction(async (tx) => {
      const { inOrganization, target } = await this.target(tx, signedIn, id);
      if (target.role === 'owner') throw ownerProtected('deactivate');
      if (id === signedIn.membership.id) throw ownMembership();
      const now = this.clock.now();
      const deactivated = await tx
        .update(memberships)
        .set({ deactivatedAt: now, updatedAt: now })
        .where(and(inOrganization, membershipIsActive))
        .returning({ id: memberships.id });
      if (deactivated.length > 0) {
        const revoked = await endWorkingTokens(tx, id, revokedBy(signedIn), now);
        await this.audit.record(tx, signedIn, {
          ...personEntry('membership.deactivated', target, { role: target.role }),
          event: { userId: target.userId },
          started: revoked.map((token) => tokenRevokedEntry(token, target)),
        });
      }
      // The sessions ending and the exports taken are part of the deactivation: they get no
      // entry of their own.
      await this.sessions.endUserSessions(target.userId, { tx });
      return {
        summary: await this.summary(tx, inOrganization),
        withdrawn: await this.exports.withdraw(tx, id, 'every'),
      };
    });
    await this.exports.clearUp(withdrawn);
    return summary;
  }

  /**
   * Reactivates the caller's organization's membership `id` and answers its team-list row: empties
   * `deactivated_at`, and nothing more, so their ended sessions and revoked access tokens stay
   * ended and they sign in afresh with the same password and role. Someone already active (the Owner, the caller) is a quiet
   * answer that changes and records nothing. A malformed, unknown or other organization's id
   * answers `404 membership_not_found`.
   */
  async reactivate(signedIn: SignedInContext, id: string): Promise<MembershipSummary> {
    return this.database.db.transaction(async (tx) => {
      const { inOrganization, target } = await this.target(tx, signedIn, id);
      const reactivated = await tx
        .update(memberships)
        .set({ deactivatedAt: null, updatedAt: this.clock.now() })
        .where(and(inOrganization, isNotNull(memberships.deactivatedAt)))
        .returning({ id: memberships.id });
      if (reactivated.length > 0) {
        await this.audit.record(tx, signedIn, {
          ...personEntry('membership.reactivated', target, { role: target.role }),
          event: { userId: target.userId },
        });
      }
      return this.summary(tx, inOrganization);
    });
  }

  /**
   * The caller's organization's membership `id`, locked until `tx` ends, and the condition that
   * picks it; a malformed, unknown or other organization's id answers `404 membership_not_found`.
   */
  private async target(
    tx: Transaction,
    signedIn: SignedInContext,
    id: string,
  ): Promise<{ inOrganization: SQL | undefined; target: Target }> {
    if (!MembershipId.safeParse(id).success) throw membershipNotFound();
    const inOrganization = and(
      eq(memberships.id, id),
      eq(memberships.organizationId, signedIn.membership.organizationId),
    );
    const [target] = await tx
      .select({ role: memberships.role, userId: memberships.userId, name: users.name })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(inOrganization)
      .for('update', { of: memberships });
    if (!target) throw membershipNotFound();
    return { inOrganization, target };
  }

  /** The team-list row of the membership `where` picks. */
  private async summary(tx: Transaction, where: SQL | undefined): Promise<MembershipSummary> {
    const [row] = await tx
      .select(summaryColumns)
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(where);
    if (!row) throw new Error('The membership vanished while it was being changed');
    return toSummary(row);
  }
}

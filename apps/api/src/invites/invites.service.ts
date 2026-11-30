import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { createdOrder, type ListQuery, positionOf, toPage } from '../api-pattern/list-page.js';
import { ProblemException } from '../api-pattern/problem.js';
import type { Activity } from '../audit/activities.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import { newLinkToken } from '../database/link-token.js';
import { invites, type MembershipRole, memberships, users } from '../database/schema/index.js';
import { violates } from '../database/violates.js';
import {
  MAIL_SETTINGS,
  MailNotSetUpError,
  MailSender,
  MailSendError,
  type MailSettings,
} from '../mail/mail-sender.js';
import { readOrganizationName } from '../organization/organization-name.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { inviteEmail, linkLifetime } from './invite-email.js';
import { alreadyOnTeam, alreadyOnTeamDeactivated } from './invite-problems.js';
import type {
  CreatedInvite,
  CreateInviteInput,
  InviteLink,
  InvitePage,
  InviteSummary,
} from './invites.schemas.js';

/**
 * Refuses inviting `email` to `organizationId`, or joining it with that email, when it is already
 * a user's (ignoring case): `409 already_on_team_deactivated` when their membership there is
 * deactivated, else `409 already_on_team`.
 */
export async function refuseExistingUser(
  db: NodePgDatabase | Transaction,
  email: string,
  organizationId: string,
): Promise<void> {
  const [existing] = await db
    .select({ deactivatedAt: memberships.deactivatedAt })
    .from(users)
    .leftJoin(
      memberships,
      and(eq(memberships.userId, users.id), eq(memberships.organizationId, organizationId)),
    )
    .where(sql`lower(${users.email}) = lower(${email})`)
    .limit(1);
  if (!existing) return;
  throw existing.deactivatedAt ? alreadyOnTeamDeactivated() : alreadyOnTeam();
}

/** An invite and its inviter, as read from the database. */
interface SummaryRow {
  id: string;
  email: string;
  role: MembershipRole;
  invitedBy: { id: string; name: string };
  sentAt: Date;
  expiresAt: Date;
}

const alreadyInvited = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'already_invited',
    'Already invited. Use Resend instead.',
  );

/** One answer for an id that is malformed, unknown or another organization's, so ids can't be probed. */
const inviteNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'invite_not_found',
    'This invite does not exist any more.',
  );

const emailNotSetUp = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'email_not_set_up',
    "Email isn't set up, so no invite email was sent. Use Copy invite link instead; the earlier link still works.",
  );

const emailSendFailed = () =>
  new ProblemException(
    HttpStatus.BAD_GATEWAY,
    'email_send_failed',
    "The invite email couldn't be sent. Use Copy invite link instead; the earlier link still works.",
  );

const InviteId = z.uuid();

/**
 * An audit entry about an invite: it is named by its email, and its details hold the email and
 * role. Its event (passed next to it) holds neither.
 */
export const inviteEntry = <A extends Activity>(
  activity: A,
  invite: { id: string; email: string; role: MembershipRole },
) => ({
  activity,
  subject: { kind: 'invite' as const, id: invite.id, name: invite.email },
  details: { email: invite.email, role: invite.role },
});

/** What an invite's audit entries name it by. */
const inviteNaming = { id: invites.id, email: invites.email, role: invites.role };

/** Invite `id`, if it is the caller's organization's. */
const theirInvite = (signedIn: SignedInContext, id: string) =>
  and(eq(invites.id, id), eq(invites.organizationId, signedIn.membership.organizationId));

/** Invites to the caller's organization, as its owner sees them. */
@Injectable()
export class InvitesService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly mail: MailSender,
    @Inject(MAIL_SETTINGS) private readonly mailSettings: MailSettings,
    private readonly audit: AuditRecorder,
  ) {}

  /** An invite as lists show it: `expired` once its link's end has come, else `pending`. */
  private toSummary(row: SummaryRow): InviteSummary {
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      status: row.expiresAt <= this.clock.now() ? 'expired' : 'pending',
      invitedBy: { id: row.invitedBy.id, name: row.invitedBy.name },
      sentAt: row.sentAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    };
  }

  /**
   * A new live link for an invite, made by `madeBy` at `now`: its token, for the link itself, and
   * what the invite's row keeps of it (only the token's hash; it works for {@link linkLifetime}).
   * Storing it kills the invite's earlier link.
   */
  private renewLink(madeBy: string, now: Date) {
    const { token, hash } = newLinkToken();
    return {
      token,
      link: {
        linkHash: hash,
        linkMadeBy: madeBy,
        expiresAt: new Date(now.getTime() + linkLifetime),
      },
    };
  }

  /**
   * Invites `email` to the caller's organization with the chosen role, with a live link for 7
   * days, then emails the link. The invite is saved first and stays saved whatever the email does;
   * `delivery` says whether it went. Anyone already a user (ignoring case) answers
   * `409 already_on_team` (`already_on_team_deactivated` when deactivated here: reactivate them
   * instead); an email with an invite, pending or expired, answers
   * `409 already_invited` (the unique index decides under a race).
   */
  async create(signedIn: SignedInContext, input: CreateInviteInput): Promise<CreatedInvite> {
    const { user, membership } = signedIn;
    await refuseExistingUser(this.database.db, input.email, membership.organizationId);
    const now = this.clock.now();
    const { token, link } = this.renewLink(user.id, now);
    const values = {
      organizationId: membership.organizationId,
      email: input.email,
      role: input.role,
      invitedBy: user.id,
      ...link,
      sentAt: now,
      createdAt: now,
    };
    const created = await this.database.db
      .transaction(async (tx) => {
        const [saved] = await tx.insert(invites).values(values).returning({ id: invites.id });
        if (!saved) throw new Error('Saving the invite returned no row.');
        await this.audit.record(tx, signedIn, {
          ...inviteEntry('invite.sent', { ...values, ...saved }),
          event: {},
        });
        return saved;
      })
      .catch((error: unknown) => {
        throw violates(error, 'invites_organization_email_unique') ? alreadyInvited() : error;
      });
    const delivery = await this.sendInviteEmail(signedIn, {
      to: values.email,
      token,
      expiresAt: values.expiresAt,
    });
    return { ...this.toSummary({ ...values, id: created.id, invitedBy: user }), delivery };
  }

  /**
   * Emails an invite's live link from the caller's organization, naming the caller as the inviter
   * and replying to them (with the "replaces" line when `resent`): whether it went. The mail sender
   * logs each attempt in one line, without the body or the token.
   */
  private async sendInviteEmail(
    signedIn: SignedInContext,
    link: { to: string; token: string; expiresAt: Date; resent?: boolean },
  ): Promise<CreatedInvite['delivery']> {
    const email = inviteEmail({
      ...link,
      organizationName: await readOrganizationName(
        this.database,
        signedIn.membership.organizationId,
      ),
      publicUrl: this.mailSettings.publicUrl ?? '',
      inviter: signedIn.user,
    });
    try {
      await this.mail.send(email);
      return { sent: true };
    } catch (error) {
      if (error instanceof MailNotSetUpError) return { sent: false, reason: 'not_set_up' };
      if (error instanceof MailSendError) return { sent: false, reason: 'failed' };
      throw error;
    }
  }

  /**
   * One page of an organization's invites, newest first (`created_at`, then `id`), pending and
   * expired alike. Reads one row more than asked to learn whether a next page exists.
   */
  async list(organizationId: string, query: ListQuery): Promise<InvitePage> {
    const { cursor, limit } = query;
    const page = createdOrder(invites, 'desc', cursor);
    const rows = await this.database.db
      .select({
        id: invites.id,
        email: invites.email,
        role: invites.role,
        invitedBy: { id: users.id, name: users.name },
        sentAt: invites.sentAt,
        expiresAt: invites.expiresAt,
        position: positionOf(invites.createdAt),
      })
      .from(invites)
      .innerJoin(users, eq(users.id, invites.invitedBy))
      .where(and(eq(invites.organizationId, organizationId), page.after))
      .orderBy(...page.order)
      .limit(limit + 1);
    return toPage(rows, limit, (row) => this.toSummary(row));
  }

  /**
   * Resend: emails a new live link for one of the organization's invites, naming the caller, and
   * only once the email went swaps it in: the earlier link stops working, the 7 days start again
   * (reviving an expired invite) and the caller made the link. When the email doesn't go the earlier
   * link keeps working: `409 email_not_set_up` or `502 email_send_failed`. A malformed, unknown or
   * other organization's id answers `404 invite_not_found`.
   */
  async resend(signedIn: SignedInContext, id: string): Promise<InviteSummary> {
    if (!InviteId.safeParse(id).success) throw inviteNotFound();
    const [invite] = await this.database.db
      .select({
        id: invites.id,
        email: invites.email,
        role: invites.role,
        invitedBy: { id: users.id, name: users.name },
      })
      .from(invites)
      .innerJoin(users, eq(users.id, invites.invitedBy))
      .where(theirInvite(signedIn, id));
    if (!invite) throw inviteNotFound();
    const now = this.clock.now();
    const { token, link } = this.renewLink(signedIn.user.id, now);
    const delivery = await this.sendInviteEmail(signedIn, {
      to: invite.email,
      token,
      expiresAt: link.expiresAt,
      resent: true,
    });
    if (!delivery.sent)
      throw delivery.reason === 'not_set_up' ? emailNotSetUp() : emailSendFailed();
    await this.database.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(invites)
        .set({ ...link, sentAt: now })
        .where(theirInvite(signedIn, id))
        .returning(inviteNaming);
      // Cancelled or accepted while the email was on its way: its link died with it.
      if (!updated) throw inviteNotFound();
      await this.audit.record(tx, signedIn, {
        ...inviteEntry('invite.resent', updated),
        event: { emailSent: true },
      });
    });
    return this.toSummary({ ...invite, sentAt: now, expiresAt: link.expiresAt });
  }

  /**
   * Makes a new live link for one of the organization's invites, on `address` (where the request
   * came in), made by the caller: the earlier link stops working and the 7 days start again. A
   * malformed, unknown or other organization's id answers `404 invite_not_found`.
   */
  async makeLink(signedIn: SignedInContext, id: string, address: string): Promise<InviteLink> {
    if (!InviteId.safeParse(id).success) throw inviteNotFound();
    const { token, link } = this.renewLink(signedIn.user.id, this.clock.now());
    await this.database.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(invites)
        .set(link)
        .where(theirInvite(signedIn, id))
        .returning(inviteNaming);
      if (!updated) throw inviteNotFound();
      await this.audit.record(tx, signedIn, {
        ...inviteEntry('invite.link_made', updated),
        event: { emailSent: false },
      });
    });
    return { link: `${address}/invite#${token}`, expiresAt: link.expiresAt.toISOString() };
  }

  /**
   * Cancels one of the organization's invites by deleting it, so its link dies with it. A
   * malformed, unknown or other organization's id answers `404 invite_not_found`.
   */
  async cancel(signedIn: SignedInContext, id: string): Promise<void> {
    if (!InviteId.safeParse(id).success) throw inviteNotFound();
    await this.database.db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(invites)
        .where(theirInvite(signedIn, id))
        .returning(inviteNaming);
      if (!deleted) throw inviteNotFound();
      await this.audit.record(tx, signedIn, {
        ...inviteEntry('invite.cancelled', deleted),
        event: {},
      });
    });
  }
}

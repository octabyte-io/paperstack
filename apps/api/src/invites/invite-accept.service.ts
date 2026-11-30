import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, gt } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { byPerson } from '../audit/person.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { linkHash } from '../database/link-token.js';
import { invites, memberships, organizations, users } from '../database/schema/index.js';
import { violates } from '../database/violates.js';
import { frameOrganization } from '../organization/frame-organization.js';
import { hashPassword } from '../passwords/password-hash.js';
import { passwordLike } from '../passwords/password-rules.js';
import type { SignedInAs } from '../sessions/sessions.schemas.js';
import {
  type NewSession,
  recordedOrigin,
  type SignInOrigin,
  SessionsService,
} from '../sessions/sessions.service.js';
import type { AcceptInviteInput, InviteLookup } from './invites.schemas.js';
import { alreadyOnTeam } from './invite-problems.js';
import { inviteEntry, refuseExistingUser } from './invites.service.js';

/** One answer for a link that is unknown, expired, cancelled, used or replaced: all alike. */
const inviteLinkDead = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'invite_link_dead',
    'This invite link no longer works. Ask the person who invited you for a new one.',
  );

/** Invites, as the invited person sees them: opening a link and joining with it. */
@Injectable()
export class InviteAcceptService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly sessions: SessionsService,
    private readonly audit: AuditRecorder,
  ) {}

  /** What a live link's page shows. Never spends the link. */
  async lookUp(token: string): Promise<InviteLookup> {
    const [found] = await this.database.db
      .select({
        organizationName: organizations.name,
        email: invites.email,
        inviterName: users.name,
      })
      .from(invites)
      .innerJoin(organizations, eq(organizations.id, invites.organizationId))
      .innerJoin(users, eq(users.id, invites.linkMadeBy))
      .where(and(eq(invites.linkHash, linkHash(token)), gt(invites.expiresAt, this.clock.now())))
      .limit(1);
    if (!found) throw inviteLinkDead();
    return found;
  }

  /**
   * Joins with a live link: spends it, makes the user (verified, since the link proved the
   * mailbox) and their membership with the invite's role, then signs them in in place of whoever
   * `origin` was signed in as. Of two accepts racing on one link, one wins and the other finds it
   * dead. An email that became a user meanwhile answers `409 already_on_team`
   * (`already_on_team_deactivated` when deactivated here), keeping the link. Joining is recorded
   * as `invite.accepted`, by the new person, from where `origin` says; not as `user.signed_in` too,
   * since that entry already says who arrived from where (only a password sign-in records one).
   */
  async accept(input: AcceptInviteInput, origin: SignInOrigin): Promise<NewSession> {
    const signedInAs = await this.join(input, origin).catch((error: unknown) => {
      throw violates(error, 'users_email_lower_unique') ? alreadyOnTeam() : error;
    });
    return this.sessions.start(signedInAs, origin);
  }

  private join(input: AcceptInviteInput, origin: SignInOrigin): Promise<Omit<SignedInAs, 'can'>> {
    const now = this.clock.now();
    return this.database.db.transaction(async (tx) => {
      // Deleting locks the row: a racing accept waits here, then finds nothing to delete.
      const [invite] = await tx
        .delete(invites)
        .where(and(eq(invites.linkHash, linkHash(input.token)), gt(invites.expiresAt, now)))
        .returning({
          id: invites.id,
          email: invites.email,
          role: invites.role,
          organizationId: invites.organizationId,
        });
      if (!invite) throw inviteLinkDead();
      await refuseExistingUser(tx, invite.email, invite.organizationId);
      const unlike = passwordLike(input.password, invite.email, 'email');
      if (unlike) throw validationFailed([{ field: 'password', message: unlike }]);
      const stamps = { createdAt: now, updatedAt: now };
      const [user] = await tx
        .insert(users)
        .values({
          name: input.name,
          email: invite.email,
          passwordHash: await hashPassword(input.password),
          verifiedAt: now,
          ...stamps,
        })
        .returning({ id: users.id, name: users.name, email: users.email });
      if (!user) throw new Error('Saving the user returned no row.');
      const [membership] = await tx
        .insert(memberships)
        .values({
          organizationId: invite.organizationId,
          userId: user.id,
          role: invite.role,
          ...stamps,
        })
        .returning({
          id: memberships.id,
          organizationId: memberships.organizationId,
          role: memberships.role,
        });
      const [organization] = await tx
        .select(frameOrganization)
        .from(organizations)
        .where(eq(organizations.id, invite.organizationId));
      if (!membership || !organization) throw new Error('Joining returned no row.');
      await this.audit.record(tx, byPerson(invite.organizationId, user, recordedOrigin(origin)), {
        ...inviteEntry('invite.accepted', invite),
        // The invite is gone: what the event is about is the membership it made.
        eventSubject: { kind: 'membership', id: membership.id },
        event: { userId: user.id, inviteId: invite.id },
      });
      return { user: { ...user, emailVerified: true }, membership, organization };
    });
  }
}

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { endWorkingTokens, tokenRevokedEntry } from '../access-tokens/tokens-store.js';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { byPerson, personSubject } from '../audit/person.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Brake } from '../brake/brake.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import { emailNotSetUp } from '../email/email.service.js';
import { EmailVerificationService } from '../email-verification/email-verification.service.js';
import { emailLayout } from '../mail/email-layout.js';
import { MAIL_SETTINGS, MailSender, type MailSettings } from '../mail/mail-sender.js';
import { namedInLog } from '../mail/recipient.js';
import { sendAfterReply } from '../mail/send-after-reply.js';
import { memberships, passwordResets, users } from '../database/schema/index.js';
import { hashPassword } from '../passwords/password-hash.js';
import { passwordLike } from '../passwords/password-rules.js';
import { SessionsService } from '../sessions/sessions.service.js';
import type { RequestOrigin } from '../sessions/signed-in.js';
import { PasswordChangedNotice } from '../passwords/password-changed-notice.js';
import type { CompleteResetInput, ResetLinkLookup } from './password-resets.schemas.js';
import {
  findLiveResetLink,
  findResetLinkUser,
  makeResetLink,
  resetLinkAddress,
  type ResetLinkUser,
} from './reset-links.js';

/** One answer for a link that is unknown, expired, used, replaced or whose user isn't active. */
const resetLinkDead = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'reset_link_dead',
    'This reset link no longer works. Ask for a new one.',
  );

/** Reset links: asking for one by email, opening it, and choosing a new password with it. */
@Injectable()
export class PasswordResetsService {
  private readonly logger = new Logger('Password resets');

  constructor(
    @Inject(MAIL_SETTINGS) private readonly settings: MailSettings,
    private readonly mail: MailSender,
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly brake: Brake,
    private readonly sessions: SessionsService,
    private readonly notice: PasswordChangedNotice,
    private readonly verification: EmailVerificationService,
    private readonly audit: AuditRecorder,
  ) {}

  /**
   * Takes a request for a reset link for `email`: answers `409` when email isn't set up and `429`
   * while the email is paused, otherwise counts it and returns at once. Only after the answer has
   * gone does it look the user up and, for an active user, make the link and send the reset
   * email, so the answer takes as long whether or not a user has the email. This breaks the
   * mail sender's "send inside the request" rule on purpose, and is no queue: an api restart at
   * that instant loses the email. Anything that goes wrong then is only logged.
   */
  async request(email: string): Promise<void> {
    if (!this.mail.isSetUp()) {
      this.logger.warn("Reset asked while email isn't set up");
      throw emailNotSetUp();
    }
    try {
      await this.brake.beforeResetRequest(email, async () =>
        namedInLog((await findResetLinkUser(this.database.db, email))?.id),
      );
    } catch (error) {
      this.logger.warn('Reset asked: paused');
      throw error;
    }
    sendAfterReply(this.logger, 'Reset asked', () => this.sendLink(email));
  }

  /** Whose password a live link resets. Never spends the link. */
  async lookUp(token: string): Promise<ResetLinkLookup> {
    const found = await findLiveResetLink(this.database.db, token, this.clock.now());
    if (!found) throw resetLinkDead();
    return { email: found.email };
  }

  /**
   * Chooses a new password with a live link. Together: saves the new password, spends the link,
   * marks the user verified (keeping an earlier date) with their verify link killed, and ends every
   * session of the user and revokes all their working access tokens in every organization, recorded
   * as `user.password_reset` by the link's owner from `origin` (the sessions it ends are not; see
   * {@link endTokensAndRecordReset} for the tokens); a password the rules refuse (or a dead link) changes nothing,
   * so the link keeps working. Then lifts any sign-in pause on the user's email and, after the
   * answer, sends the password-changed notice. Signs nobody in. Of two tries racing on one link,
   * one wins and the other finds it dead.
   */
  async complete(input: CompleteResetInput, origin: RequestOrigin): Promise<void> {
    const now = this.clock.now();
    const { user, ended } = await this.database.db.transaction(async (tx) => {
      const found = await findLiveResetLink(tx, input.token, now, { lock: true });
      if (!found) throw resetLinkDead();
      const unlike = passwordLike(input.password, found.email, 'email');
      if (unlike) throw validationFailed([{ field: 'password', message: unlike }]);
      await tx
        .update(users)
        .set({ passwordHash: await hashPassword(input.password), updatedAt: now })
        .where(eq(users.id, found.userId));
      await tx.delete(passwordResets).where(eq(passwordResets.userId, found.userId));
      // The link reached the user's inbox, which proves the address is theirs.
      await this.verification.markVerified(tx, found.userId, now);
      await this.endTokensAndRecordReset(tx, found, now, origin);
      return { user: found, ended: await this.sessions.endUserSessions(found.userId, { tx }) };
    });
    await this.brake.passwordChanged(user.email);
    this.logger.log(
      `Password reset for ${namedInLog(user.userId)}, ${String(ended)} sessions ended`,
    );
    this.notice.sendAfterReply(user, now);
  }

  /**
   * Revokes every working access token of the link's owner, in each organization they belong to,
   * saving them as who revoked it (with their role there), and records `user.password_reset` in
   * the link's organization and in every other one where tokens ended, each starting one
   * `access_token.revoked` per token ended there.
   */
  private async endTokensAndRecordReset(
    tx: Transaction,
    found: { userId: string; name: string; email: string; organizationId: string },
    now: Date,
    origin: RequestOrigin,
  ): Promise<void> {
    const owner = { id: found.userId, name: found.name, email: found.email };
    const holder = { userId: owner.id, name: owner.name };
    const places = await tx
      .select({
        id: memberships.id,
        organizationId: memberships.organizationId,
        role: memberships.role,
      })
      .from(memberships)
      .where(eq(memberships.userId, owner.id))
      .orderBy(asc(memberships.createdAt), asc(memberships.id));
    for (const place of places) {
      const revoked = await endWorkingTokens(tx, place.id, { ...holder, role: place.role }, now);
      if (place.organizationId !== found.organizationId && revoked.length === 0) continue;
      await this.audit.record(tx, byPerson(place.organizationId, owner, origin), {
        activity: 'user.password_reset',
        subject: personSubject(owner),
        started: revoked.map((token) => tokenRevokedEntry(token, holder)),
      });
    }
  }

  private async sendLink(email: string): Promise<void> {
    const user = await findResetLinkUser(this.database.db, email);
    const who = namedInLog(user?.id);
    if (!user) {
      this.logger.log(`Reset asked for ${who}: no such user`);
      return;
    }
    if (!user.active) {
      this.logger.log(`Reset asked for ${who}: deactivated`);
      return;
    }
    const token = await makeResetLink(this.database.db, user.id, this.clock.now());
    this.logger.log(`Reset asked for ${who}: link made`);
    await this.sendResetEmail(user, token);
  }

  private async sendResetEmail(user: ResetLinkUser, token: string): Promise<void> {
    const publicUrl = this.settings.publicUrl ?? '';
    const { organizationName } = user;
    const content = emailLayout({
      organizationName,
      publicUrl,
      heading: 'Reset your password',
      paragraphs: [
        `Someone asked to reset the password for ${user.email} on PaperStack for ${organizationName}.`,
        'Choose a new password with the button below. This link works once, for 1 hour.',
        "Didn't ask for this? You can ignore this email. Your password stays the same.",
      ],
      button: { text: 'Choose a new password', link: resetLinkAddress(publicUrl, token) },
    });
    await this.mail.send({
      kind: 'reset',
      userId: user.id,
      fromName: organizationName,
      to: user.email,
      subject: 'Reset your PaperStack password',
      ...content,
    });
  }
}

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { Brake } from '../brake/brake.js';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { Database, type Transaction } from '../database/database.js';
import { linkHash, newLinkToken } from '../database/link-token.js';
import { users, verifyLinks } from '../database/schema/index.js';
import { emailLayout } from '../mail/email-layout.js';
import { readOrganizationName } from '../organization/organization-name.js';
import {
  MAIL_SETTINGS,
  MailSender,
  MailSendError,
  type MailSettings,
} from '../mail/mail-sender.js';
import type { SignedInContext } from '../sessions/signed-in.js';

/** A verify link works for 3 days after it is made. */
const linkLifetime = 3 * day;

const alreadyVerified = () =>
  new ProblemException(HttpStatus.CONFLICT, 'already_verified', 'Your email is already verified.');

/** Not the shared `email.service` one: the agreed wording here also says where to set email up. */
const emailNotSetUp = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'email_not_set_up',
    "Email isn't set up yet. Set it up in Settings, then try again.",
  );

/** Not the shared `email.service` one: that one is about the test email and carries a reason. */
const emailSendFailed = () =>
  new ProblemException(
    HttpStatus.BAD_GATEWAY,
    'email_send_failed',
    "Couldn't send the email. Try again later.",
  );

/** One answer for a link that is unknown, expired, used or replaced: all alike. */
const verifyLinkDead = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'verify_link_dead',
    'This verify link no longer works. Sign in and send a new one from your profile.',
  );

/** Proving a user's email address is theirs, with a link emailed to it. */
@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger('Mail');

  constructor(
    @Inject(MAIL_SETTINGS) private readonly settings: MailSettings,
    private readonly mail: MailSender,
    private readonly brake: Brake,
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  /**
   * Emails the signed-in user a new verify link, 5 per user in 15 minutes. Only once the email has
   * gone out does the new link replace their old one, so a failed send leaves an older link
   * working. Only real send tries count towards the brake: a press while already verified or
   * while email is off doesn't. Answers `409` when they are already verified or email isn't set up, and `502` when
   * the mail server didn't take the email.
   */
  async sendLink(signedIn: SignedInContext): Promise<void> {
    const { user } = signedIn;
    if (user.emailVerified) throw alreadyVerified();
    if (!this.mail.isSetUp()) {
      this.logger.warn(`Email verify to user ${user.id}: not set up`);
      throw emailNotSetUp();
    }
    await this.brake.beforeVerifyEmail(user.id);
    const { token, hash } = newLinkToken();
    const publicUrl = this.settings.publicUrl ?? '';
    const link = `${publicUrl}/verify-email#${token}`;
    const organizationName = await readOrganizationName(
      this.database,
      signedIn.membership.organizationId,
    );
    const content = emailLayout({
      organizationName,
      publicUrl,
      heading: 'Verify your email address',
      paragraphs: [
        `Hi ${user.name}, please verify that ${user.email} is your email address. This makes sure emails from PaperStack, like password resets, reach you.`,
        'This link works once and expires in 3 days. If you asked for more than one, use the newest email.',
        "Didn't expect this email? Someone may have typed your address by mistake. You can ignore it; nothing will change.",
      ],
      button: { text: 'Verify email address', link },
    });
    try {
      await this.mail.send({
        kind: 'verify',
        userId: user.id,
        fromName: organizationName,
        to: user.email,
        subject: 'Verify your email for PaperStack',
        ...content,
      });
    } catch (error) {
      if (error instanceof MailSendError) throw emailSendFailed();
      throw error;
    }
    const now = this.clock.now();
    const row = {
      linkHash: hash,
      expiresAt: new Date(now.getTime() + linkLifetime),
      createdAt: now,
    };
    await this.database.db
      .insert(verifyLinks)
      .values({ userId: user.id, ...row })
      .onConflictDoUpdate({ target: verifyLinks.userId, set: row });
  }

  /**
   * Uses a verify link: a live one verifies its user and stops working. Answers `404` for a link
   * that is unknown, expired, used or replaced alike. Never signs anyone in or out.
   */
  async confirm(token: string): Promise<void> {
    const now = this.clock.now();
    await this.database.db.transaction(async (tx) => {
      const [used] = await tx
        .delete(verifyLinks)
        .where(and(eq(verifyLinks.linkHash, linkHash(token)), gt(verifyLinks.expiresAt, now)))
        .returning({ userId: verifyLinks.userId });
      if (!used) throw verifyLinkDead();
      await this.markVerified(tx, used.userId, now);
    });
  }

  /**
   * Marks a user verified at `now` unless they already were (the first date is kept), and deletes
   * their verify link, inside the caller's transaction. For anything else that proves the mailbox,
   * such as a completed password reset.
   */
  async markVerified(tx: Transaction, userId: string, now: Date): Promise<void> {
    await tx
      .update(users)
      .set({ verifiedAt: now })
      .where(and(eq(users.id, userId), isNull(users.verifiedAt)));
    await tx.delete(verifyLinks).where(eq(verifyLinks.userId, userId));
  }
}

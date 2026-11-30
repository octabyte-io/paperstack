import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { emailLayout, utcDateTime } from '../mail/email-layout.js';
import { readOrganizationName } from '../organization/organization-name.js';
import {
  MAIL_SETTINGS,
  MailNotSetUpError,
  MailSender,
  MailSendError,
  type MailSettings,
} from '../mail/mail-sender.js';
import type { MailSendReason } from '../mail/mail-send-reason.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { EmailState, TestEmailInput, TestEmailResult } from './email.schemas.js';

/** Answered by anything that needs email while it isn't set up. */
export const emailNotSetUp = () =>
  new ProblemException(HttpStatus.CONFLICT, 'email_not_set_up', "Email isn't set up.");

/** The mail server didn't take the test email; `reason` says why, never the raw error. */
const emailSendFailed = (reason: MailSendReason) =>
  new ProblemException(
    HttpStatus.BAD_GATEWAY,
    'email_send_failed',
    "The test email couldn't be sent.",
    { members: { reason } },
  );

/** What the email settings screen needs: the settings in use and the test email. */
@Injectable()
export class EmailService {
  constructor(
    @Inject(MAIL_SETTINGS) private readonly settings: MailSettings,
    private readonly mail: MailSender,
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  /** Whether email is set up and, when it is, the settings in use (never the password). */
  async state(signedIn: SignedInContext): Promise<EmailState> {
    const { email, publicUrl } = this.settings;
    if (email === undefined || publicUrl === undefined) return { setUp: false };
    return {
      setUp: true,
      settings: {
        host: email.host,
        security: email.security,
        port: email.port,
        portIsDefault: email.portIsDefault,
        username: email.auth?.username ?? null,
        passwordSet: email.auth !== undefined,
        fromName: await readOrganizationName(this.database, signedIn.membership.organizationId),
        fromAddress: email.fromAddress,
        tlsSkipVerify: email.tlsSkipVerify,
        publicUrl,
      },
    };
  }

  /**
   * Sends the fixed test email to the given address. Answers `409` when email isn't set up and
   * `502` with the reason when the mail server didn't take it.
   */
  async sendTest(signedIn: SignedInContext, input: TestEmailInput): Promise<TestEmailResult> {
    const publicUrl = this.settings.publicUrl ?? '';
    const organizationName = await readOrganizationName(
      this.database,
      signedIn.membership.organizationId,
    );
    const sentAt = utcDateTime(this.clock.now());
    const content = emailLayout({
      organizationName,
      publicUrl,
      heading: 'Email is working',
      paragraphs: [
        `This is a test email from PaperStack for ${organizationName}. If you can read this, outgoing email is set up correctly. Sent by ${signedIn.user.name} on ${sentAt}.`,
      ],
      button: { text: 'Open PaperStack', link: publicUrl },
    });
    try {
      await this.mail.send({
        kind: 'test',
        fromName: organizationName,
        to: input.to,
        subject: 'Test email from PaperStack',
        ...content,
      });
    } catch (error) {
      if (error instanceof MailNotSetUpError) throw emailNotSetUp();
      if (error instanceof MailSendError) throw emailSendFailed(error.reason);
      throw error;
    }
    return { to: input.to };
  }
}

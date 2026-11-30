import { Inject, Injectable, Logger } from '@nestjs/common';
import { emailLayout, utcDateTime } from '../mail/email-layout.js';
import { MAIL_SETTINGS, MailSender, type MailSettings } from '../mail/mail-sender.js';
import { namedInLog, type Recipient } from '../mail/recipient.js';
import { sendAfterReply } from '../mail/send-after-reply.js';

/**
 * The password-changed notice: the email a user gets every time their password changes, with a way
 * back through the forgot-password page if it wasn't them. Like the reset email, it is sent after
 * the answer, without waiting, and the change always stands: a skipped or failed notice is only
 * logged.
 */
@Injectable()
export class PasswordChangedNotice {
  private readonly logger = new Logger('Password-changed notice');

  constructor(
    @Inject(MAIL_SETTINGS) private readonly settings: MailSettings,
    private readonly mail: MailSender,
  ) {}

  /** Sends `user` the notice for a change at `changedAt`, once the current answer has gone. */
  sendAfterReply(user: Recipient, changedAt: Date): void {
    const who = namedInLog(user.userId);
    sendAfterReply(this.logger, `Password changed for ${who}: notice`, async () => {
      if (!this.mail.isSetUp()) {
        this.logger.log(`Password changed for ${who}: notice skipped: email not set up`);
        return;
      }
      await this.send(user, changedAt);
    });
  }

  private async send(user: Recipient, changedAt: Date): Promise<void> {
    const publicUrl = this.settings.publicUrl ?? '';
    const { organizationName } = user;
    const content = emailLayout({
      organizationName,
      publicUrl,
      heading: 'Your password was changed',
      paragraphs: [
        `The password for ${user.email} on PaperStack for ${organizationName} was changed on ${utcDateTime(changedAt)}.`,
        "If this was you, there's nothing else to do.",
        "If it wasn't you, reset your password now and tell whoever runs PaperStack here.",
      ],
      button: { text: 'Reset your password', link: `${publicUrl}/forgot-password` },
    });
    await this.mail.send({
      kind: 'password-changed',
      userId: user.userId,
      fromName: organizationName,
      to: user.email,
      subject: 'Your PaperStack password was changed',
      ...content,
    });
  }
}

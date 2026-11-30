import { Inject, Injectable, Logger } from '@nestjs/common';
import { emailLayout, utcDateTime } from '../mail/email-layout.js';
import { MAIL_SETTINGS, MailSender, type MailSettings } from '../mail/mail-sender.js';
import { namedInLog, type Recipient } from '../mail/recipient.js';
import { sendAfterReply } from '../mail/send-after-reply.js';
import { roleWords } from '../roles/role-words.js';
import type { NamedToken, RevokedBy } from './tokens-store.js';

/** A revoked token as the email names it: never the token itself. */
type RevokedToken = Pick<NamedToken, 'name' | 'hint'>;

/** Who revoked the tokens, named as they are, with their role then. */
type Revoker = Pick<RevokedBy, 'name' | 'role'>;

/** A token as the email names it, such as `"Backup script" (pst_…a1b2)`. */
const named = (token: RevokedToken) => `"${token.name}" (pst_…${token.hint})`;

/**
 * The token-revoked notice: the email a user gets when someone else revokes one or all of their
 * access tokens, naming each token (never the secret), who revoked it and when, so a script that
 * stops working isn't a mystery. One email for revoking all of them. Sent after the answer, without
 * waiting; the revoke always stands, and a skipped or failed notice is only logged.
 */
@Injectable()
export class TokenRevokedNotice {
  private readonly logger = new Logger('Token-revoked notice');

  constructor(
    @Inject(MAIL_SETTINGS) private readonly settings: MailSettings,
    private readonly mail: MailSender,
  ) {}

  /** Tells `user` that `by` revoked `tokens` at `revokedAt`, once the current answer has gone. */
  sendAfterReply(
    user: Recipient,
    tokens: readonly RevokedToken[],
    by: Revoker,
    revokedAt: Date,
  ): void {
    const who = namedInLog(user.userId);
    sendAfterReply(this.logger, `Access tokens revoked for ${who}: notice`, async () => {
      if (!this.mail.isSetUp()) {
        this.logger.log(`Access tokens revoked for ${who}: notice skipped: email not set up`);
        return;
      }
      await this.send(user, tokens, by, revokedAt);
    });
  }

  private async send(
    user: Recipient,
    tokens: readonly RevokedToken[],
    by: Revoker,
    revokedAt: Date,
  ): Promise<void> {
    const publicUrl = this.settings.publicUrl ?? '';
    const { organizationName } = user;
    const [only] = tokens;
    const one = tokens.length === 1 && only !== undefined;
    const revoker = `${by.name} (${roleWords[by.role]})`;
    const when = utcDateTime(revokedAt);
    const content = emailLayout({
      organizationName,
      publicUrl,
      heading: one ? 'Your access token was revoked' : 'Your access tokens were revoked',
      paragraphs: [
        one
          ? `${revoker} revoked your access token ${named(only)} on PaperStack for ${organizationName} on ${when}.`
          : `${revoker} revoked all your access tokens on PaperStack for ${organizationName} on ${when}: ${tokens.map(named).join(', ')}.`,
        one
          ? 'Scripts using it can no longer call PaperStack.'
          : 'Scripts using them can no longer call PaperStack.',
        'If you still need one, make a new access token on your Profile.',
      ],
      button: { text: 'Open your Profile', link: `${publicUrl}/profile` },
    });
    await this.mail.send({
      kind: 'access-token-revoked',
      userId: user.userId,
      fromName: organizationName,
      to: user.email,
      subject: one
        ? 'Your PaperStack access token was revoked'
        : 'Your PaperStack access tokens were revoked',
      ...content,
    });
  }
}

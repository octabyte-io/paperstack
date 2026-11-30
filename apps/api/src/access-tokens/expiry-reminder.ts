import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, inArray, isNull, lte, sql } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { RepeatedSweep } from '../clock/repeated-sweep.js';
import { Database } from '../database/database.js';
import { accessTokens, memberships } from '../database/schema/index.js';
import { emailLayout, utcDateTime } from '../mail/email-layout.js';
import { MAIL_SETTINGS, MailSender, type MailSettings } from '../mail/mail-sender.js';
import { membershipRecipients } from '../mail/membership-recipients.js';
import { namedInLog, type Recipient } from '../mail/recipient.js';
import { membershipIsActive } from '../sessions/active-membership.js';
import { workingAt } from './tokens-store.js';

/** How long before a token ends its reminder goes out; tokens made for no longer get none. */
const remindBefore = 7 * day;

/** How often the reminder sweep looks for tokens now due one. */
const every = day / 24;

/** A token whose reminder is due, with who it goes to. */
interface DueToken extends Recipient {
  name: string;
  hint: string;
  expiresAt: Date;
}

/**
 * The "your access token ends in 7 days" reminder: one email to a working token's user once it is
 * within 7 days of its end, only for tokens made for longer than that. Looked for when the api
 * starts, then every hour. Each token is marked as reminded before its email goes, so it is sent
 * at most once even with several api processes; a failed send is only logged. While email isn't
 * set up nothing is marked, so the reminders still go once it is. Never the secret, and no audit
 * entry.
 */
@Injectable()
export class ExpiryReminder extends RepeatedSweep {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    @Inject(MAIL_SETTINGS) private readonly settings: MailSettings,
    private readonly mail: MailSender,
  ) {
    super(new Logger('Access tokens'), 'Sending access token reminders failed', every);
  }

  protected async sweep(): Promise<void> {
    if (!this.mail.isSetUp()) return;
    for (const token of await this.markDue()) {
      try {
        await this.send(token);
      } catch (error) {
        this.logger.error(
          `Reminder to ${namedInLog(token.userId)} for a token ending ${token.expiresAt.toISOString()} failed: ${String(error)}`,
        );
      }
    }
  }

  /** Marks every working token now due its reminder as reminded, answering them with who to tell. */
  private async markDue(): Promise<DueToken[]> {
    const now = this.clock.now();
    const activeMemberships = this.database.db
      .select({ id: memberships.id })
      .from(memberships)
      .where(membershipIsActive);
    const due = await this.database.db
      .update(accessTokens)
      .set({ reminderSentAt: now })
      .where(
        and(
          isNull(accessTokens.reminderSentAt),
          workingAt(now),
          lte(accessTokens.expiresAt, new Date(now.getTime() + remindBefore)),
          sql`${accessTokens.expiresAt} - ${accessTokens.createdAt} > make_interval(days => ${remindBefore / day})`,
          inArray(accessTokens.membershipId, activeMemberships),
        ),
      )
      .returning({
        name: accessTokens.name,
        hint: accessTokens.hint,
        expiresAt: accessTokens.expiresAt,
        membershipId: accessTokens.membershipId,
      });
    if (due.length === 0) return [];
    const recipients = await membershipRecipients(
      this.database.db,
      due.map((token) => token.membershipId),
    );
    return due.flatMap(({ membershipId, ...token }) => {
      const recipient = recipients.get(membershipId);
      return recipient ? [{ ...token, ...recipient }] : [];
    });
  }

  private async send(token: DueToken): Promise<void> {
    const publicUrl = this.settings.publicUrl ?? '';
    const { organizationName } = token;
    const content = emailLayout({
      organizationName,
      publicUrl,
      heading: 'Your access token ends soon',
      paragraphs: [
        `Your access token "${token.name}" (pst_…${token.hint}) for ${organizationName} ends on ${utcDateTime(token.expiresAt)}.`,
        'After that, any script using it will be refused.',
        'If you still need it, make a new token on your Profile and put it in your script before then.',
      ],
      button: { text: 'Open your Profile', link: `${publicUrl}/profile` },
    });
    await this.mail.send({
      kind: 'access-token-reminder',
      userId: token.userId,
      fromName: organizationName,
      to: token.email,
      subject: `Your access token "${token.name}" ends soon`,
      ...content,
    });
  }
}

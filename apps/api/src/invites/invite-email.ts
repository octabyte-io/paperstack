import { day } from '../clock/days.js';
import { emailLayout, utcDateTime } from '../mail/email-layout.js';
import type { OutgoingEmail } from '../mail/mail-sender.js';

/** What an invite email says: who invites whom to which organization, and its live link. */
interface InviteEmailFacts {
  organizationName: string;
  /** The public address (ADR 0012): the link's base, never the request's `Host`. */
  publicUrl: string;
  /** Who made the live link: named in the email, and where replies go. */
  inviter: { name: string; email: string };
  to: string;
  token: string;
  expiresAt: Date;
  /** Sent by Resend: says this email replaces any earlier one. */
  resent?: boolean;
}

/** How long an invite's link works after it is made, in milliseconds: 7 days. */
export const linkLifetime = 7 * day;

const replacesLine = 'This replaces any earlier invite email. Older links no longer work.';

/**
 * The email that invites someone, from the organization, with an "Accept invite" button to
 * `PUBLIC_URL/invite#<token>`. The role is never named. Resend adds its "replaces" line as one more
 * paragraph just above the button, with the same subject.
 */
export function inviteEmail(facts: InviteEmailFacts): OutgoingEmail {
  const { organizationName, publicUrl, inviter } = facts;
  const paragraphs = [
    `${inviter.name} (${inviter.email}) invited you to join ${organizationName} on PaperStack, where the team keeps its documents.`,
    `Choose your name and password to get started. This link works once and expires on ${utcDateTime(facts.expiresAt)} (${String(linkLifetime / day)} days from now).`,
    'Not expecting this? You can ignore this email. Nothing is created unless you accept.',
  ] as const;
  const content = emailLayout({
    organizationName,
    publicUrl,
    heading: `Join ${organizationName} on PaperStack`,
    paragraphs: facts.resent ? [...paragraphs, replacesLine] : [...paragraphs],
    button: { text: 'Accept invite', link: `${publicUrl}/invite#${facts.token}` },
  });
  return {
    kind: 'invite',
    fromName: organizationName,
    to: facts.to,
    replyTo: inviter.email,
    subject: `${inviter.name} invited you to join ${organizationName} on PaperStack`,
    ...content,
  };
}

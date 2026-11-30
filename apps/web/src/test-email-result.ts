import { z } from 'zod';
import type { components } from '@/lib/api/schema.gen';
import { type Banner, Problem, troubleText, tryAgainIn } from './form-problem';

/** One thing to try, tagged with what to check: `.env` settings, or a command to run. */
interface Tip {
  text: string;
  settings: string[];
}

/** Why a test email failed, in plain words: the step that broke (when known) and what to try. */
export interface SendFailure {
  step?: string;
  title: string;
  text: string;
  tips: Tip[];
}

/** What the test email form shows after a send: a result box under the form, or a field message. */
export interface TestEmailResult {
  banner?: Banner;
  failure?: SendFailure;
  fieldError?: string;
}

type Reason = NonNullable<components['schemas']['Problem']['reason']>;

const tip = (text: string, ...settings: string[]): Tip => ({ text, settings });

/** What the screen says for each reason the api gives for a failed send. */
const failures: Record<Reason, SendFailure> = {
  credentials_rejected: {
    step: 'Signed in',
    title: 'Wrong username or password',
    text: "The mail server didn't accept the username and password.",
    tips: [
      tip('Check the username and password.', 'SMTP_USERNAME', 'SMTP_PASSWORD'),
      tip('Gmail, Outlook and iCloud need an app password, not your usual one.'),
      tip('Restart PaperStack after changing .env.'),
    ],
  },
  unreachable: {
    step: 'Reached the server',
    title: "Can't reach the mail server",
    text: "PaperStack couldn't connect to the mail server.",
    tips: [
      tip('Check the server name.', 'SMTP_HOST'),
      tip('Check the port. Most providers use 587 or 465.', 'SMTP_PORT'),
      tip('Some hosting companies block outgoing mail ports.'),
    ],
  },
  timed_out: {
    step: 'Reached the server',
    title: 'The mail server took too long to answer',
    text: 'No answer came in time.',
    tips: [
      tip(
        "Port and security often don't match: 465 needs tls, 587 needs starttls.",
        'SMTP_SECURITY',
        'SMTP_PORT',
      ),
      tip('A firewall may be dropping the connection.'),
    ],
  },
  security_mismatch: {
    step: 'Secure connection',
    title: "The secure connection didn't work",
    text: "PaperStack and the mail server couldn't agree on encryption.",
    tips: [
      tip(
        'Match security to the port: 465 needs tls, 587 needs starttls.',
        'SMTP_SECURITY',
        'SMTP_PORT',
      ),
      tip(
        'A self-made certificate needs SMTP_TLS_SKIP_VERIFY=true. Only on a network you trust.',
        'SMTP_TLS_SKIP_VERIFY',
      ),
    ],
  },
  refused: {
    step: 'Email accepted',
    title: 'The mail server refused the email',
    text: "It answered, but wouldn't take this email.",
    tips: [
      tip('The sender must be an address your provider lets you send from.', 'SMTP_FROM_ADDRESS'),
      tip('The server may need a username and password.', 'SMTP_USERNAME', 'SMTP_PASSWORD'),
      tip('Check the recipient address.'),
    ],
  },
  other: {
    title: "The test email couldn't be sent",
    text: 'Something unexpected went wrong. The full error is in the api log.',
    tips: [tip('Read the api log.', 'docker compose logs api')],
  },
};

/** The `502 email_send_failed` answer; a reason this page doesn't know counts as `other`. */
const SendFailed = z.object({
  code: z.literal('email_send_failed'),
  reason: z.string().optional(),
});

const couldNotSend = {
  tone: 'danger',
  title: "The test email couldn't be sent",
  text: 'Try again in a moment. If it keeps failing, the api log says why.',
} satisfies Banner;

/** What to show for a failed send's `reason`. */
function failureFor(reason: string | undefined): SendFailure {
  return Object.hasOwn(failures, reason ?? '') ? failures[reason as Reason] : failures.other;
}

/** The calm amber note for too many test emails: a pause, not a fault. */
function paused(retryAfter: string | null): TestEmailResult {
  return {
    banner: {
      tone: 'warning',
      title: 'Too many test emails',
      // The api pauses test emails for 10 minutes; that is the wait when it doesn't say.
      text: tryAgainIn(retryAfter, { fallbackMinutes: 10, about: true }),
    },
  };
}

/**
 * Turns the answer to `POST /api/v1/email/test` into what the form shows: `sent` is the api's
 * answer to a send that went out, `problem` the body of any other answer (`undefined` when the api
 * didn't answer) and `retryAfter` its `Retry-After` header. Problems are told apart by their
 * stable `code`; a failed send says which step broke and what to try; anything unexpected gets a
 * plain message.
 */
export function testEmailResult(
  sent: { to: string } | undefined,
  problem: unknown,
  retryAfter: string | null = null,
): TestEmailResult {
  if (sent) {
    return {
      banner: {
        tone: 'success',
        title: 'Test email sent',
        text: `Sent to ${sent.to}. Check the inbox (and the spam folder) in a minute.`,
      },
    };
  }
  const failed = SendFailed.safeParse(problem);
  if (failed.success) return { failure: failureFor(failed.data.reason) };
  const parsed = Problem.safeParse(problem);
  if (parsed.success && parsed.data.code === 'validation_failed') {
    return { fieldError: 'Enter an email address, such as jane@acme.com.' };
  }
  if (parsed.success && parsed.data.code === 'too_many_test_emails') return paused(retryAfter);
  return { banner: { ...couldNotSend, text: troubleText(problem, couldNotSend.text) } };
}

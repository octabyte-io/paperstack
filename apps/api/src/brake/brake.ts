import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';
import { countedIp } from '../counts/ip-count-key.js';
import { namedInLog, normalizedEmail } from '../mail/recipient.js';
import { AttemptCounts } from './attempt-counts.js';

/**
 * How long tries are counted over, and a pause lasts: 15 minutes for sign-in, setup, invite,
 * verify and reset links, 10 for test emails. Fixed in code, no setting.
 */
const guessWindow = 15 * 60 * 1000;
const testEmailWindow = 10 * 60 * 1000;

/**
 * Emails are counted as {@link normalizedEmail} has them, as sign-in matches them; IPs by their
 * count key ({@link countedIp}).
 */
const keys = {
  email: (email: string) => `sign-in-email:${normalizedEmail(email)}`,
  signInIp: (ip: string) => `sign-in-ip:${ip}`,
  setupIp: (ip: string) => `setup-ip:${ip}`,
  inviteIp: (ip: string) => `invite-ip:${ip}`,
  verifyLinkIp: (ip: string) => `verify-link-ip:${ip}`,
  resetEmail: (email: string) => `reset-email:${normalizedEmail(email)}`,
  resetIp: (ip: string) => `reset-ip:${ip}`,
  testEmail: (userId: string) => `test-email-user:${userId}`,
  verifyEmail: (userId: string) => `verify-email-user:${userId}`,
};

/** The `retry-after` header for a pause with `pausedFor` milliseconds left, in whole seconds. */
const retryAfter = (pausedFor: number) => ({ 'retry-after': String(Math.ceil(pausedFor / 1000)) });

/** The refusal of a paused try, given how many milliseconds the pause has left. */
type Refusal = (pausedFor: number) => ProblemException;

const tooManyAttempts =
  (detail: string): Refusal =>
  (pausedFor) =>
    new ProblemException(HttpStatus.TOO_MANY_REQUESTS, 'too_many_attempts', detail, {
      headers: retryAfter(pausedFor),
    });

const tooManySignIns = tooManyAttempts('Too many sign-in attempts. Try again in a few minutes.');
/** Wrong current passwords, counted with wrong sign-ins, while the caller stays signed in. */
const tooManyWrongPasswords = tooManyAttempts(
  'Too many wrong passwords. Try again in a few minutes. You stay signed in.',
);
/** Guessing at invite, verify or reset links. */
const tooManyLinkTries = tooManyAttempts('Too many tries. Try again in a few minutes.');
const tooManyResetRequests = tooManyAttempts(
  'Too many reset requests. Try again in a few minutes.',
);
const tooManyVerifyEmails = tooManyAttempts(
  'Too many verify emails sent. Try again in a few minutes.',
);

const tooManyTestEmails: Refusal = (pausedFor) => {
  const minutes = Math.max(1, Math.ceil(pausedFor / 60_000));
  return new ProblemException(
    HttpStatus.TOO_MANY_REQUESTS,
    'too_many_test_emails',
    `Too many test emails. Try again in about ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}.`,
    { headers: retryAfter(pausedFor) },
  );
};

/** One brake: how many tries it lets through in its window, how it refuses, and its log name. */
interface BrakeRule {
  limit: number;
  /** Milliseconds tries are counted over, and a pause lasts. */
  window: number;
  refusal: Refusal;
  /** What the log line says is paused, such as `Sign-in`. */
  label: string;
}

/** Every brake, one rule each. */
const rules = {
  /** Wrong sign-in tries per email. */
  email: { limit: 5, window: guessWindow, refusal: tooManySignIns, label: 'Sign-in' },
  /** Any sign-in tries per IP. */
  signInIp: { limit: 30, window: guessWindow, refusal: tooManySignIns, label: 'Sign-in' },
  /** Setup tries per IP. */
  setupIp: { limit: 10, window: guessWindow, refusal: tooManySignIns, label: 'Setup' },
  /** Invite link tries (lookup and accept together) per IP. */
  inviteIp: { limit: 30, window: guessWindow, refusal: tooManyLinkTries, label: 'Invite links' },
  /** Verify link tries per IP, counted apart from invite links. */
  verifyLinkIp: {
    limit: 30,
    window: guessWindow,
    refusal: tooManyLinkTries,
    label: 'Verify links',
  },
  /** Reset link requests per email, known or not alike. */
  resetEmail: {
    limit: 3,
    window: guessWindow,
    refusal: tooManyResetRequests,
    label: 'Reset requests',
  },
  /** Reset link tries (asking, looking up and completing together) per IP. */
  resetIp: { limit: 30, window: guessWindow, refusal: tooManyLinkTries, label: 'Reset links' },
  /** Test emails per user. */
  testEmail: {
    limit: 5,
    window: testEmailWindow,
    refusal: tooManyTestEmails,
    label: 'Test emails',
  },
  /** Verify emails per user. */
  verifyEmail: {
    limit: 5,
    window: guessWindow,
    refusal: tooManyVerifyEmails,
    label: 'Verify emails',
  },
} satisfies Record<string, BrakeRule>;

/** The brakes counted per IP by a guard, before the body is checked. */
export type IpBrakeRule = 'signInIp' | 'inviteIp' | 'verifyLinkIp' | 'resetIp';

/** How the log names an IP whose tries are paused: never the address itself (ADR 0130). */
const oneAddress = 'one IP address';

/** How long a rule's pause lasts, as the log says it, such as `15 minutes`. */
const pauseLength = (rule: BrakeRule) => `${String(rule.window / 60_000)} minutes`;

/**
 * The brake on guessing passwords and links: too many tries pause sign-in, setup, invite links,
 * verify links or reset links for 15 minutes, never for good. It also stops one inbox being
 * flooded with reset emails: 3 requests per email in 15 minutes. A paused try is refused before any password is checked and
 * doesn't lengthen the pause. It also brakes test emails, so a mail server and inbox aren't
 * hammered: 5 per user in 10 minutes. Verify emails likewise, so nobody's inbox is flooded: 5 per
 * user in 15 minutes.
 */
@Injectable()
export class Brake {
  private readonly logger = new Logger('Brake');

  constructor(private readonly counts: AttemptCounts) {}

  /**
   * Refuses a try while its IP is paused under `rule`; otherwise counts it for the IP. Runs before
   * the body is checked, so every try counts, a malformed one too. Invite lookup and accept share
   * one count; reset request, lookup and complete share another, apart from sign-in's.
   */
  async beforeTryFrom(rule: IpBrakeRule, ip: string | undefined): Promise<void> {
    await this.refuseOrCount(keys[rule](countedIp(ip)), rules[rule], oneAddress);
  }

  /** Refuses a sign-in while its email is paused, before any password is checked. */
  async beforeSignIn(email: string): Promise<void> {
    await this.refuseWhilePaused(keys.email(email), rules.email);
  }

  /**
   * Refuses a password change while its email is paused for wrong sign-ins, before the current
   * password is checked; the refusal says the caller stays signed in.
   */
  async beforePasswordChange(email: string): Promise<void> {
    await this.refuseWhilePaused(keys.email(email), {
      ...rules.email,
      refusal: tooManyWrongPasswords,
    });
  }

  /**
   * Counts a wrong sign-in for its email, known or not alike; the pause it starts is logged naming
   * `userId`, the user with that email (none when nobody has it).
   */
  async signInFailed(email: string, userId: string | undefined): Promise<void> {
    const { pausesNow } = await this.counts.record(
      keys.email(email),
      rules.email.limit,
      rules.email.window,
    );
    if (pausesNow) {
      this.logger.warn(
        `${rules.email.label} paused for ${pauseLength(rules.email)} for ${namedInLog(userId)} after too many wrong tries`,
      );
    }
  }

  /** A successful sign-in clears its email's wrong tries. */
  async signInSucceeded(email: string): Promise<void> {
    await this.counts.clear(keys.email(email));
  }

  /** A new password clears its email's wrong sign-in tries and lifts any pause on them. */
  async passwordChanged(email: string): Promise<void> {
    await this.counts.clear(keys.email(email));
  }

  /** Refuses a setup try while its IP is paused; otherwise counts it. */
  async beforeSetup(ip: string | undefined): Promise<void> {
    await this.refuseOrCount(keys.setupIp(countedIp(ip)), rules.setupIp, oneAddress);
  }

  /**
   * Refuses a reset link request while its email is paused; otherwise counts it. The pause it
   * starts is logged naming whoever `whose` (asked only then) says has the email.
   */
  async beforeResetRequest(email: string, whose: () => Promise<string>): Promise<void> {
    await this.refuseOrCount(keys.resetEmail(email), rules.resetEmail, whose);
  }

  /**
   * Refuses a test email while its sender is paused; otherwise counts it, whether it is then sent,
   * fails, or is refused as malformed.
   */
  async beforeTestEmail(userId: string): Promise<void> {
    await this.refuseOrCount(keys.testEmail(userId), rules.testEmail, `user ${userId}`);
  }

  /**
   * Refuses a verify email while its user is paused; otherwise counts it, whether it is then sent
   * or fails. The caller checks first that a send is worth trying, so other refusals don't count.
   */
  async beforeVerifyEmail(userId: string): Promise<void> {
    await this.refuseOrCount(keys.verifyEmail(userId), rules.verifyEmail, `user ${userId}`);
  }

  /**
   * Refuses a try while `key` is paused under `rule`; otherwise counts it, logging the pause it
   * starts for `who` (such as `user <id>`, or a function answering it, asked only then).
   */
  private async refuseOrCount(
    key: string,
    rule: BrakeRule,
    who: string | (() => Promise<string>),
  ): Promise<void> {
    const { pausedFor, pausesNow } = await this.counts.record(key, rule.limit, rule.window);
    if (pausedFor > 0) throw rule.refusal(pausedFor);
    if (pausesNow) {
      const named = typeof who === 'string' ? who : await who();
      this.logger.warn(
        `${rule.label} paused for ${pauseLength(rule)} for ${named} after too many tries`,
      );
    }
  }

  private async refuseWhilePaused(key: string, rule: BrakeRule): Promise<void> {
    const pausedFor = await this.counts.pausedFor(key);
    if (pausedFor > 0) throw rule.refusal(pausedFor);
  }
}

import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { EmailSettings } from '../settings/settings.js';
import type { MailSendReason } from './mail-send-reason.js';
import { namedInLog } from './recipient.js';

/** Injection token of the email settings in use: `@Inject(MAIL_SETTINGS) settings: MailSettings`. */
export const MAIL_SETTINGS = Symbol('MailSettings');

/** How the api sends mail, as loaded at boot. */
export interface MailSettings {
  /** Present exactly while email is set up. */
  email?: EmailSettings;
  /** The public address (ADR 0012); always present while email is set up. */
  publicUrl?: string;
}

/** True while email is set up with the public address its links start with. */
export const emailIsSetUp = ({ email, publicUrl }: MailSettings): boolean =>
  email !== undefined && publicUrl !== undefined;

/** Injection token of the mail time limits: `@Inject(MAIL_TIMEOUTS) timeouts: MailTimeouts`. */
export const MAIL_TIMEOUTS = Symbol('MailTimeouts');

/** How long a send may take; far shorter than Nodemailer's own, so a wrong setting fails within a request. */
export interface MailTimeouts {
  /** To connect and be greeted. */
  connectMs: number;
  /** For the whole send, however much the server talks; also the longest silence on the socket. */
  sendMs: number;
}

/** About 10 s to connect and greet, about 30 s for the whole send. */
export const defaultMailTimeouts: MailTimeouts = { connectMs: 10_000, sendMs: 30_000 };

/** One already-built email. */
export interface OutgoingEmail {
  /** A short label for the log line, such as `test`. */
  kind: string;
  /** The user it goes to, whom the log line names; none for an address no user has (ADR 0130). */
  userId?: string;
  /**
   * The sender's display name: the organization's current name. The caller reads it once and uses
   * the same value in the email's text, so the two always agree.
   */
  fromName: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
}

/** Thrown by {@link MailSender.send} when email isn't set up; nothing was sent or connected. */
export class MailNotSetUpError extends Error {
  constructor() {
    super("Email isn't set up");
    this.name = 'MailNotSetUpError';
  }
}

/** Thrown by {@link MailSender.send} for any failed send; the raw error went only to the api log. */
export class MailSendError extends Error {
  constructor(readonly reason: MailSendReason) {
    super(`Email couldn't be sent: ${reason}`);
    this.name = 'MailSendError';
  }
}

/** What Nodemailer's errors carry that tells failures apart. */
interface NodemailerError {
  code?: unknown;
  message?: unknown;
  library?: unknown;
}

/**
 * True for a socket error that is really a certificate or TLS-version failure. Nodemailer replaces
 * the socket error's own code with `ESOCKET`, so its message and OpenSSL library tell it apart.
 */
function isTlsFailure(error: NodemailerError): boolean {
  if (error.library === 'SSL routines') return true;
  return (
    typeof error.message === 'string' &&
    /certificate|self[- ]signed|wrong version number/i.test(error.message)
  );
}

/** The reason for a failed send, from Nodemailer's error code. */
function reasonOf(error: NodemailerError): MailSendReason {
  switch (error.code) {
    case 'EAUTH':
      return 'credentials_rejected';
    case 'EDNS':
    case 'ECONNECTION':
      return 'unreachable';
    case 'ESOCKET':
      return isTlsFailure(error) ? 'security_mismatch' : 'unreachable';
    case 'ETIMEDOUT':
      return 'timed_out';
    case 'ETLS':
      return 'security_mismatch';
    case 'EENVELOPE':
    case 'EMESSAGE':
      return 'refused';
    default:
      return 'other';
  }
}

/** Anything shaped like an email address, as a mail server's reply may quote the recipient. */
const emailAddresses = /[^\s<>"'(),;:[\]]+@[^\s<>"'(),;:[\]]+/g;

/**
 * The raw error for the api log: its code and message, any email address in it replaced by
 * `[address]` (ADR 0130).
 */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error).replace(emailAddresses, '[address]');
  const { code } = error as NodemailerError;
  const message = error.message.replace(emailAddresses, '[address]');
  return `${typeof code === 'string' ? code : 'no code'} ${message}`;
}

/** Waits `ms`, then fails with `timed_out`; `cancel` stops the wait. */
function deadline(ms: number): { reached: Promise<never>; cancel: () => void } {
  let timer: NodeJS.Timeout | undefined;
  const reached = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        Object.assign(new Error(`The whole send took over ${String(ms)} ms`), {
          code: 'ETIMEDOUT',
        }),
      );
    }, ms);
  });
  return {
    reached,
    cancel: () => {
      clearTimeout(timer);
    },
  };
}

/**
 * Sends email through the mail server in the settings, one email at a time and right away. The
 * sender is always the organization (the name the caller read at this send) at `SMTP_FROM_ADDRESS`.
 */
@Injectable()
export class MailSender {
  private readonly logger = new Logger('Mail');

  constructor(
    @Inject(MAIL_SETTINGS) private readonly settings: MailSettings,
    @Inject(MAIL_TIMEOUTS) private readonly timeouts: MailTimeouts,
  ) {}

  /** True exactly while email is set up (`SMTP_HOST` is set). */
  isSetUp(): boolean {
    return this.settings.email !== undefined;
  }

  /**
   * Sends one email. Throws {@link MailNotSetUpError} without connecting when email is off, and
   * {@link MailSendError} when the mail server can't be reached, won't take the email, or the
   * whole send runs past its time limit (`timed_out`; the connection is closed).
   */
  async send(email: OutgoingEmail): Promise<void> {
    const attempt = `Email ${email.kind} to ${namedInLog(email.userId)}`;
    const settings = this.settings.email;
    if (settings === undefined) {
      this.logger.warn(`${attempt}: not set up`);
      throw new MailNotSetUpError();
    }
    // A fresh connection per email, built from the current settings: no pool to go stale.
    const transport = createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.security === 'tls',
      requireTLS: settings.security === 'starttls',
      ignoreTLS: settings.security === 'none',
      tls: { rejectUnauthorized: !settings.tlsSkipVerify },
      auth: settings.auth && { user: settings.auth.username, pass: settings.auth.password },
      connectionTimeout: this.timeouts.connectMs,
      greetingTimeout: this.timeouts.connectMs,
      socketTimeout: this.timeouts.sendMs,
    });
    // Nodemailer has no limit on the whole send: a server that keeps talking would hold it forever.
    const cap = deadline(this.timeouts.sendMs);
    try {
      const sending = transport.sendMail({
        from: { name: email.fromName, address: settings.fromAddress },
        to: email.to,
        replyTo: email.replyTo,
        subject: email.subject,
        text: email.text,
        html: email.html,
      });
      await Promise.race([sending, cap.reached]);
    } catch (error) {
      const reason = reasonOf(error as NodemailerError);
      this.logger.error(`${attempt}: failed (${reason}): ${describe(error)}`);
      throw new MailSendError(reason);
    } finally {
      cap.cancel();
      transport.close();
    }
    this.logger.log(`${attempt}: sent`);
  }
}

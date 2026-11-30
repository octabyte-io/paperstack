import { describe, expect, it } from 'vitest';
import { testEmailResult } from './test-email-result';

const problem = (status: number, code: string, extra: object = {}) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...extra,
});

const couldNotSend = {
  banner: {
    tone: 'danger',
    title: "The test email couldn't be sent",
    text: 'Try again in a moment. If it keeps failing, the api log says why.',
  },
};

/** What the result box shows for a failed send with the given `reason`. */
const failure = (reason: string) =>
  testEmailResult(undefined, problem(502, 'email_send_failed', { reason })).failure;

describe('what the test email form shows after a send', () => {
  it('says the test email was sent, naming the address the api sent it to', () => {
    expect(testEmailResult({ to: 'ops@acme.com' }, undefined)).toEqual({
      banner: {
        tone: 'success',
        title: 'Test email sent',
        text: 'Sent to ops@acme.com. Check the inbox (and the spam folder) in a minute.',
      },
    });
  });

  it('asks for a real address under the field when the api refuses the one typed', () => {
    const body = problem(400, 'validation_failed', {
      errors: [{ field: 'to', message: 'Invalid email address' }],
    });

    expect(testEmailResult(undefined, body)).toEqual({
      fieldError: 'Enter an email address, such as jane@acme.com.',
    });
  });

  it('names the sign-in step when the username or password was rejected', () => {
    expect(failure('credentials_rejected')).toEqual({
      step: 'Signed in',
      title: 'Wrong username or password',
      text: "The mail server didn't accept the username and password.",
      tips: [
        { text: 'Check the username and password.', settings: ['SMTP_USERNAME', 'SMTP_PASSWORD'] },
        {
          text: 'Gmail, Outlook and iCloud need an app password, not your usual one.',
          settings: [],
        },
        { text: 'Restart PaperStack after changing .env.', settings: [] },
      ],
    });
  });

  it('names reaching the server when it could not be reached or did not answer', () => {
    expect(failure('unreachable')).toEqual({
      step: 'Reached the server',
      title: "Can't reach the mail server",
      text: "PaperStack couldn't connect to the mail server.",
      tips: [
        { text: 'Check the server name.', settings: ['SMTP_HOST'] },
        { text: 'Check the port. Most providers use 587 or 465.', settings: ['SMTP_PORT'] },
        { text: 'Some hosting companies block outgoing mail ports.', settings: [] },
      ],
    });
    expect(failure('timed_out')).toEqual({
      step: 'Reached the server',
      title: 'The mail server took too long to answer',
      text: 'No answer came in time.',
      tips: [
        {
          text: "Port and security often don't match: 465 needs tls, 587 needs starttls.",
          settings: ['SMTP_SECURITY', 'SMTP_PORT'],
        },
        { text: 'A firewall may be dropping the connection.', settings: [] },
      ],
    });
  });

  it('names the secure connection when encryption did not work', () => {
    expect(failure('security_mismatch')).toEqual({
      step: 'Secure connection',
      title: "The secure connection didn't work",
      text: "PaperStack and the mail server couldn't agree on encryption.",
      tips: [
        {
          text: 'Match security to the port: 465 needs tls, 587 needs starttls.',
          settings: ['SMTP_SECURITY', 'SMTP_PORT'],
        },
        {
          text: 'A self-made certificate needs SMTP_TLS_SKIP_VERIFY=true. Only on a network you trust.',
          settings: ['SMTP_TLS_SKIP_VERIFY'],
        },
      ],
    });
  });

  it('names the email being accepted when the server refused it', () => {
    expect(failure('refused')).toEqual({
      step: 'Email accepted',
      title: 'The mail server refused the email',
      text: "It answered, but wouldn't take this email.",
      tips: [
        {
          text: 'The sender must be an address your provider lets you send from.',
          settings: ['SMTP_FROM_ADDRESS'],
        },
        {
          text: 'The server may need a username and password.',
          settings: ['SMTP_USERNAME', 'SMTP_PASSWORD'],
        },
        { text: 'Check the recipient address.', settings: [] },
      ],
    });
  });

  it('points at the api log, naming no step, when a send failed for another reason', () => {
    const other = {
      failure: {
        title: "The test email couldn't be sent",
        text: 'Something unexpected went wrong. The full error is in the api log.',
        tips: [{ text: 'Read the api log.', settings: ['docker compose logs api'] }],
      },
    };

    expect(
      testEmailResult(undefined, problem(502, 'email_send_failed', { reason: 'other' })),
    ).toEqual(other);
    expect(testEmailResult(undefined, problem(502, 'email_send_failed'))).toEqual(other);
  });

  it.each([
    ['600', 10],
    ['170', 3],
    ['30', 1],
  ])('turns Retry-After %s seconds into a calm amber note of about %i minutes', (seconds, n) => {
    const result = testEmailResult(undefined, problem(429, 'too_many_test_emails'), seconds);

    expect(result).toEqual({
      banner: {
        tone: 'warning',
        title: 'Too many test emails',
        text: `Try again in about ${String(n)} ${n === 1 ? 'minute' : 'minutes'}.`,
      },
    });
  });

  it('assumes the full 10 minutes when Retry-After is missing', () => {
    expect(
      testEmailResult(undefined, problem(429, 'too_many_test_emails'), null).banner?.text,
    ).toBe('Try again in about 10 minutes.');
  });

  it('shows a plain message for anything else unexpected', () => {
    expect(testEmailResult(undefined, problem(500, 'internal'))).toEqual(couldNotSend);
    expect(testEmailResult(undefined, undefined)).toEqual(couldNotSend);
  });
});

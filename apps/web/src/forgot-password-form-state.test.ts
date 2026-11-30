import { describe, expect, it } from 'vitest';
import { forgotPasswordAnswer } from './forgot-password-form-state';

const problem = (status: number, code: string, extra: object = {}) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...extra,
});

const serverTrouble = {
  kind: 'form',
  fieldErrors: {},
  banner: {
    tone: 'danger',
    title: "The reset link couldn't be sent",
    text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
  },
};

describe('what the forgot-password page shows after asking for a reset link', () => {
  it('shows "Check your email" for 202, whether or not a user has the email', () => {
    expect(forgotPasswordAnswer(202, undefined)).toEqual({ kind: 'sent' });
  });

  it('shows "Email isn\'t set up here" for 409 email_not_set_up', () => {
    expect(forgotPasswordAnswer(409, problem(409, 'email_not_set_up'))).toEqual({
      kind: 'email-not-set-up',
    });
  });

  it('keeps the form with a warning for 429', () => {
    expect(forgotPasswordAnswer(429, problem(429, 'too_many_attempts'))).toEqual({
      kind: 'form',
      fieldErrors: {},
      banner: {
        tone: 'warning',
        title: 'Too many reset requests',
        text: 'Try again in a few minutes.',
      },
    });
  });

  it('puts a message under the email field the api refused', () => {
    const body = problem(400, 'validation_failed', {
      errors: [{ field: 'email', message: 'Invalid email address' }],
    });

    expect(forgotPasswordAnswer(400, body)).toEqual({
      kind: 'form',
      fieldErrors: { email: 'Enter your email address, like jane@acme.com.' },
    });
  });

  it('says the server had trouble for anything else, or no answer at all', () => {
    expect(forgotPasswordAnswer(500, problem(500, 'internal_error'))).toEqual(serverTrouble);
    expect(forgotPasswordAnswer(409, problem(409, 'something_else'))).toEqual(serverTrouble);
    expect(forgotPasswordAnswer(undefined, undefined)).toEqual(serverTrouble);
    expect(forgotPasswordAnswer(502, '<html>Bad gateway</html>')).toEqual(serverTrouble);
  });
});

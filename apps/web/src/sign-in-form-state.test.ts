import { describe, expect, it } from 'vitest';
import { arrivalBanner, signInProblemToFormState } from './sign-in-form-state';

const problem = (status: number, code: string, extra: object = {}) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...extra,
});

const wrong = {
  fieldErrors: {},
  banner: {
    tone: 'danger',
    title: 'Email or password is wrong',
    text: 'Check both and try again.',
  },
  clearPassword: true,
};

describe('what the sign-in form shows after a failed attempt', () => {
  it('puts a message under each missing field, with no banner, keeping the password', () => {
    const body = problem(400, 'validation_failed', {
      errors: [
        { field: 'email', message: 'Required' },
        { field: 'password', message: 'Required' },
        { field: 'email', message: 'Too long' },
      ],
    });

    expect(signInProblemToFormState(body, null)).toEqual({
      fieldErrors: { email: 'Enter your email.', password: 'Enter your password.' },
      clearPassword: false,
    });
  });

  it('marks only the field the api named', () => {
    const body = problem(400, 'validation_failed', {
      errors: [{ field: 'password', message: 'Required' }],
    });

    expect(signInProblemToFormState(body, null).fieldErrors).toEqual({
      password: 'Enter your password.',
    });
  });

  it('shows the red wrong-email-or-password banner and clears the password', () => {
    expect(signInProblemToFormState(problem(401, 'invalid_credentials'), null)).toEqual(wrong);
  });

  it('tells a deactivated person who to ask, in a red banner, clearing the password', () => {
    expect(signInProblemToFormState(problem(403, 'membership_deactivated'), null)).toEqual({
      fieldErrors: {},
      banner: {
        tone: 'danger',
        title: "You've been deactivated on this team",
        text: 'Ask the owner or an admin.',
      },
      clearPassword: true,
    });
  });

  it.each([
    ['900', 15],
    ['840', 14],
    ['61', 2],
    ['60', 1],
    ['5', 1],
  ])('turns Retry-After %s seconds into an amber paused banner of %i minutes', (seconds, n) => {
    expect(signInProblemToFormState(problem(429, 'too_many_attempts'), seconds)).toEqual({
      fieldErrors: {},
      banner: {
        tone: 'warning',
        title: 'Too many tries',
        text: `Sign-in for this email is paused. Try again in ${String(n)} ${n === 1 ? 'minute' : 'minutes'}.`,
      },
      clearPassword: true,
    });
  });

  it.each([null, '', 'soon'])('assumes the full 15 minutes when Retry-After is %j', (header) => {
    expect(signInProblemToFormState(problem(429, 'too_many_attempts'), header).banner?.text).toBe(
      'Sign-in for this email is paused. Try again in 15 minutes.',
    );
  });

  it.each([
    ['no answer', undefined],
    ['a body that is not a problem', '<html>Bad gateway</html>'],
    ['an unknown problem', problem(500, 'internal_error')],
    ['a refused cross-site request', problem(403, 'csrf_rejected')],
  ])('shows a generic red banner for %s, keeping the password', (_, body) => {
    expect(signInProblemToFormState(body, null)).toEqual({
      fieldErrors: {},
      banner: {
        tone: 'danger',
        title: "Sign-in didn't work",
        text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
      },
      clearPassword: false,
    });
  });

  it('says how long to wait when the flood limit refused the sign-in, keeping the password', () => {
    // The shared browser-side client words the refusal's detail with its Retry-After.
    const body = problem(429, 'rate_limited', {
      detail: 'Too many requests. Try again in 30 seconds.',
    });

    expect(signInProblemToFormState(body, '30')).toEqual({
      fieldErrors: {},
      banner: {
        tone: 'danger',
        title: "Sign-in didn't work",
        text: 'Too many requests. Try again in 30 seconds.',
      },
      clearPassword: false,
    });
  });
});

describe('the banner on arriving at the sign-in page', () => {
  it('says setup is done when the email comes from setup', () => {
    expect(arrivalBanner({ email: 'jane@acme.com' })).toEqual({
      tone: 'success',
      title: 'Setup is done',
      text: 'Sign in with the password you just chose.',
    });
  });

  it('says an invited person is already on the team, even with their email filled in', () => {
    expect(arrivalBanner({ email: 'bo@example.com', 'already-on-team': '1' })).toEqual({
      tone: 'info',
      title: "You're already on the team",
      text: 'Sign in with your password.',
    });
  });

  it('says the password changed after a reset, with the email filled in', () => {
    expect(arrivalBanner({ email: 'Ann@Example.com', 'password-changed': '1' })).toEqual({
      tone: 'success',
      title: 'Password changed',
      text: 'Sign in with your new password.',
    });
  });

  it('says you are signed out', () => {
    expect(arrivalBanner({ 'signed-out': '1' })).toEqual({
      tone: 'info',
      title: "You're signed out",
    });
  });

  it('says the session ended', () => {
    expect(arrivalBanner({ expired: '1', next: '/documents' })).toEqual({
      tone: 'info',
      title: 'Your session ended',
      text: 'Sign in again to pick up where you left off.',
    });
  });

  it('shows nothing on a plain visit', () => {
    expect(arrivalBanner({})).toBeUndefined();
    expect(arrivalBanner({ next: '/documents' })).toBeUndefined();
  });
});

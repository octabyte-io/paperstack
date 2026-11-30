import { describe, expect, it } from 'vitest';
import { resetLookupProblemToOutcome, resetProblemToFormState } from './reset-password-form-state';

const problem = (status: number, code: string, extra: object = {}) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...extra,
});

const serverTrouble = {
  tone: 'danger',
  title: "The password wasn't changed",
  text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
};

const tooManyTries = {
  tone: 'warning',
  title: 'Too many tries',
  text: 'Try again in 15 minutes.',
};

describe('what a failed lookup shows', () => {
  it('shows the dead-link screen for a dead link', () => {
    expect(resetLookupProblemToOutcome(problem(404, 'reset_link_dead'), null)).toEqual({
      kind: 'dead',
    });
  });

  it('says to wait while this IP is paused', () => {
    expect(resetLookupProblemToOutcome(problem(429, 'too_many_attempts'), '900')).toEqual({
      kind: 'trouble',
      banner: tooManyTries,
    });
  });

  it('says the server had a problem for anything else, or no answer', () => {
    const trouble = {
      kind: 'trouble',
      banner: {
        tone: 'danger',
        title: "The reset link couldn't be checked",
        text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
      },
    };
    expect(resetLookupProblemToOutcome(problem(500, 'internal_error'), null)).toEqual(trouble);
    expect(resetLookupProblemToOutcome(undefined, null)).toEqual(trouble);
  });
});

describe('what a failed save shows', () => {
  it("puts the api's password message under the field", () => {
    const body = problem(400, 'validation_failed', {
      errors: [{ field: 'password', message: 'Too common. Choose something harder to guess.' }],
    });

    expect(resetProblemToFormState(body, null)).toEqual({
      kind: 'fix',
      fieldErrors: { password: 'Too common. Choose something harder to guess.' },
    });
  });

  it('shows the dead-link screen when the link died while the form was open', () => {
    expect(resetProblemToFormState(problem(404, 'reset_link_dead'), null)).toEqual({
      kind: 'dead',
    });
  });

  it('shows the dead-link screen when the api refused the token itself', () => {
    const body = problem(400, 'validation_failed', {
      errors: [{ field: 'token', message: 'Too big.' }],
    });
    expect(resetProblemToFormState(body, null)).toEqual({ kind: 'dead' });
  });

  it('says to wait while this IP is paused', () => {
    expect(resetProblemToFormState(problem(429, 'too_many_attempts'), '900')).toEqual({
      kind: 'fix',
      fieldErrors: {},
      banner: tooManyTries,
    });
  });

  it('says the server had a problem for anything else, or no answer', () => {
    const trouble = { kind: 'fix', fieldErrors: {}, banner: serverTrouble };
    expect(resetProblemToFormState(problem(500, 'internal_error'), null)).toEqual(trouble);
    expect(resetProblemToFormState(undefined, null)).toEqual(trouble);
  });
});

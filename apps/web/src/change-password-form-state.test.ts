import { describe, expect, it } from 'vitest';
import { changePasswordProblemToFormState } from './change-password-form-state';

const problem = (status: number, code: string, extra: object = {}) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...extra,
});

describe('changePasswordProblemToFormState', () => {
  it('puts a wrong current password under the current password field', () => {
    expect(changePasswordProblemToFormState(problem(400, 'wrong_current_password'), null)).toEqual({
      fieldErrors: { currentPassword: 'Your current password is incorrect.' },
    });
  });

  it("puts each refused field's own message under it", () => {
    const body = problem(400, 'validation_failed', {
      errors: [
        { field: 'currentPassword', message: 'Required.' },
        { field: 'newPassword', message: 'Must be different from your current password.' },
      ],
    });

    expect(changePasswordProblemToFormState(body, null)).toEqual({
      fieldErrors: {
        currentPassword: 'Required.',
        newPassword: 'Must be different from your current password.',
      },
    });
  });

  it('says to wait, and that they stay signed in, while their email is paused', () => {
    expect(changePasswordProblemToFormState(problem(429, 'too_many_attempts'), '900')).toEqual({
      fieldErrors: {},
      banner: {
        tone: 'warning',
        title: 'Too many wrong passwords',
        text: 'Try again in 15 minutes. You stay signed in.',
      },
    });
  });

  it('says the server had a problem for anything else, or no answer', () => {
    const trouble = {
      fieldErrors: {},
      banner: {
        tone: 'danger',
        title: "The password wasn't changed",
        text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
      },
    };
    expect(changePasswordProblemToFormState(problem(500, 'internal_error'), null)).toEqual(trouble);
    expect(changePasswordProblemToFormState(undefined, null)).toEqual(trouble);
    const unknownField = problem(400, 'validation_failed', {
      errors: [{ field: 'extra', message: 'Unknown field.' }],
    });
    expect(changePasswordProblemToFormState(unknownField, null)).toEqual(trouble);
  });
});

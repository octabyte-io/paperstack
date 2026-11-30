import { describe, expect, it } from 'vitest';
import { problemToFormState } from './setup-form-state';

function problem(status: number, code: string, detail: string, extra: object = {}) {
  return { type: 'about:blank', title: 'Problem', status, code, detail, ...extra };
}

const generic = {
  title: "Setup didn't finish",
  text: "PaperStack's server had a problem or didn't answer. What you entered is still here, so try again in a moment.",
};

describe('turning a failed setup answer into what the form shows', () => {
  it('puts each 400 message under its field and counts the fields in the banner', () => {
    const body = problem(400, 'validation_failed', 'Some fields are not valid.', {
      errors: [
        { field: 'organizationName', message: 'Enter your organization name.' },
        { field: 'password', message: 'Use at least 12 characters.' },
        { field: 'setupCode', message: 'Enter the setup code from the api log.' },
      ],
    });

    expect(problemToFormState(body)).toEqual({
      kind: 'fix',
      fieldErrors: {
        organizationName: 'Enter your organization name.',
        password: 'Use at least 12 characters.',
        setupCode: 'Enter the setup code from the api log.',
      },
      banner: { title: '3 fields need fixing' },
    });
  });

  it('says "1 field" for one field and keeps only the first message of a field', () => {
    const body = problem(400, 'validation_failed', 'Some fields are not valid.', {
      errors: [
        { field: 'password', message: 'Use at least 12 characters.' },
        { field: 'password', message: 'This password is too common.' },
      ],
    });

    expect(problemToFormState(body)).toEqual({
      kind: 'fix',
      fieldErrors: { password: 'Use at least 12 characters.' },
      banner: { title: '1 field needs fixing' },
    });
  });

  it('puts the 403 message under the setup code field, with no banner', () => {
    const detail =
      "That code doesn't match. Copy it again from the api log; it changes when the api restarts.";

    expect(problemToFormState(problem(403, 'setup_code_invalid', detail))).toEqual({
      kind: 'fix',
      fieldErrors: { setupCode: detail },
    });
  });

  it('turns 409 into the already-done screen', () => {
    const body = problem(409, 'setup_already_done', 'Setup was already completed on this server.');

    expect(problemToFormState(body)).toEqual({ kind: 'already-done' });
  });

  it('shows a generic banner for a 500, keeping no field messages', () => {
    const body = problem(500, 'internal_error', 'Something went wrong on our side.');

    expect(problemToFormState(body)).toEqual({ kind: 'fix', fieldErrors: {}, banner: generic });
  });

  it.each([
    ['no answer at all (network failure)', undefined],
    ['an answer that is not a problem', '<html>Bad gateway</html>'],
  ])('shows the same generic banner for %s', (_, body) => {
    expect(problemToFormState(body)).toEqual({ kind: 'fix', fieldErrors: {}, banner: generic });
  });

  it('shows the api message in the banner when a 400 names no form field', () => {
    const body = problem(400, 'validation_failed', 'Some fields are not valid.', {
      errors: [{ field: 'nickname', message: 'Unknown field.' }],
    });

    expect(problemToFormState(body)).toEqual({
      kind: 'fix',
      fieldErrors: {},
      banner: { title: "Setup didn't finish", text: 'Some fields are not valid.' },
    });
  });
});

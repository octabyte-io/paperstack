import { describe, expect, it } from 'vitest';
import {
  acceptProblemToFormState,
  inviteScreen,
  lookupProblemToOutcome,
} from './accept-form-state';
import type { SignedIn } from './signed-in';

const problem = (status: number, code: string, extra: object = {}) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...extra,
});

const invite = { organizationName: 'Acme Docs', email: 'Bo@Example.com', inviterName: 'Ann Lee' };

const ann: SignedIn = {
  user: { id: 'u1', name: 'Ann Lee', email: 'ann@example.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Docs', logoUrl: null },
  can: [],
  topLevel: 'manage',
};

const serverTrouble = {
  tone: 'danger',
  title: "Joining didn't work",
  text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
};

describe('what a failed lookup shows', () => {
  it('shows the dead-link screen for a dead link', () => {
    expect(lookupProblemToOutcome(problem(404, 'invite_link_dead'), null)).toEqual({
      kind: 'dead',
    });
  });

  it('shows an amber paused banner for too many tries, in minutes', () => {
    expect(lookupProblemToOutcome(problem(429, 'too_many_attempts'), '540')).toEqual({
      kind: 'trouble',
      banner: {
        tone: 'warning',
        title: 'Too many tries',
        text: 'Try again in 9 minutes.',
      },
    });
  });

  it.each([
    ['no answer', undefined],
    ['an unexpected problem', problem(500, 'internal_error')],
  ])('shows a server-trouble banner for %s', (_, body) => {
    expect(lookupProblemToOutcome(body, null)).toEqual({ kind: 'trouble', banner: serverTrouble });
  });
});

describe('what the accept form shows after a failed attempt', () => {
  it('puts the api’s message under each bad field (the first per field), counted in the banner', () => {
    const body = problem(400, 'validation_failed', {
      errors: [
        { field: 'name', message: 'Required' },
        { field: 'password', message: 'Must not be the same as the email.' },
        { field: 'password', message: 'Too long' },
      ],
    });

    expect(acceptProblemToFormState(body, null)).toEqual({
      kind: 'fix',
      fieldErrors: { name: 'Required', password: 'Must not be the same as the email.' },
      banner: { title: '2 fields need fixing' },
    });
  });

  it('treats a refused token as a dead link', () => {
    const body = problem(400, 'validation_failed', {
      errors: [{ field: 'token', message: 'Too long' }],
    });

    expect(acceptProblemToFormState(body, null)).toEqual({ kind: 'dead' });
  });

  it('shows the dead-link screen when the link died meanwhile', () => {
    expect(acceptProblemToFormState(problem(404, 'invite_link_dead'), null)).toEqual({
      kind: 'dead',
    });
  });

  it('offers sign-in when the email is already on the team', () => {
    expect(acceptProblemToFormState(problem(409, 'already_on_team'), null)).toEqual({
      kind: 'already-on-team',
    });
  });

  it('says who to ask when the email is on the team but deactivated', () => {
    expect(acceptProblemToFormState(problem(409, 'already_on_team_deactivated'), null)).toEqual({
      kind: 'deactivated-on-team',
    });
  });

  it('shows the paused banner for too many tries', () => {
    expect(acceptProblemToFormState(problem(429, 'too_many_attempts'), '60')).toEqual({
      kind: 'fix',
      fieldErrors: {},
      banner: { tone: 'warning', title: 'Too many tries', text: 'Try again in 1 minute.' },
    });
  });

  it.each([
    ['no answer', undefined],
    ['an unexpected problem', problem(500, 'internal_error')],
  ])('shows a server-trouble banner for %s', (_, body) => {
    expect(acceptProblemToFormState(body, null)).toEqual({
      kind: 'fix',
      fieldErrors: {},
      banner: serverTrouble,
    });
  });
});

describe('which screen the invite page shows', () => {
  it('says it is checking until the lookup answers', () => {
    expect(inviteScreen('checking', undefined)).toEqual({ kind: 'checking' });
  });

  it('shows the form to a signed-out visitor', () => {
    expect(inviteScreen({ kind: 'found', invite }, undefined)).toEqual({ kind: 'form', invite });
  });

  it('warns a signed-in visitor that joining signs them out here first', () => {
    expect(inviteScreen({ kind: 'found', invite }, ann)).toEqual({
      kind: 'form',
      invite,
      signedInAs: 'Ann Lee',
    });
  });

  it.each([
    ['the lookup', { kind: 'dead' } as const, undefined],
    ['the accept', { kind: 'found', invite } as const, { kind: 'dead' } as const],
  ])('shows the dead-link screen when %s finds the link dead', (_, found, accepted) => {
    expect(inviteScreen(found, ann, accepted)).toEqual({ kind: 'dead' });
  });

  it('shows the trouble banner on the join card when the lookup failed', () => {
    const banner = { title: 'Too many tries' };

    expect(inviteScreen({ kind: 'trouble', banner }, undefined)).toEqual({
      kind: 'trouble',
      banner,
    });
  });

  it('offers sign-in with the invite’s email when it joined meanwhile', () => {
    expect(inviteScreen({ kind: 'found', invite }, undefined, { kind: 'already-on-team' })).toEqual(
      { kind: 'already-on-team', email: 'Bo@Example.com' },
    );
  });

  it('says who to ask, offering no sign-in, when the email is deactivated on the team', () => {
    expect(
      inviteScreen({ kind: 'found', invite }, undefined, { kind: 'deactivated-on-team' }),
    ).toEqual({ kind: 'deactivated-on-team' });
  });

  it('keeps the form up while fields need fixing', () => {
    const fix = { kind: 'fix', fieldErrors: { name: 'Required' } } as const;

    expect(inviteScreen({ kind: 'found', invite }, undefined, fix)).toEqual({
      kind: 'form',
      invite,
    });
  });
});

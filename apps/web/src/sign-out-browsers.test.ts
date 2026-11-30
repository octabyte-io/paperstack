import { describe, expect, it } from 'vitest';
import {
  afterSignOutAnswer,
  othersLine,
  signOutConfirm,
  type SignOutTarget,
} from './sign-out-browsers';

const here = { id: 'here', current: true, browser: 'Chrome', os: 'macOS' };
const firefox = { id: 'firefox', current: false, browser: 'Firefox', os: 'Linux' };
const phone = { id: 'phone', current: false, browser: 'Chrome', os: 'Android' };

const one: SignOutTarget = { kind: 'one', browser: firefox };
const others: SignOutTarget = { kind: 'others' };

describe('the pop-up before signing browsers out', () => {
  it('names the one browser', () => {
    expect(signOutConfirm({ kind: 'one', browser: phone })).toEqual({
      question: 'Sign out Chrome on Android?',
      description: 'That browser will need to sign in again.',
    });
  });

  it('names an unreadable browser as unknown', () => {
    expect(
      signOutConfirm({
        kind: 'one',
        browser: { id: 'x', current: false, browser: null, os: null },
      }).question,
    ).toBe('Sign out Unknown browser?');
  });

  it('asks about all other browsers', () => {
    expect(signOutConfirm(others)).toEqual({
      question: 'Sign out all other browsers?',
      description: 'Every browser but this one will need to sign in again.',
    });
  });
});

describe('what happens after the api answers a sign-out', () => {
  const shown = { items: [here, firefox, phone], nextCursor: 'more' };

  it('removes the one browser and says so when it was signed out, keeping the rest to load', () => {
    expect(afterSignOutAnswer(shown, one, 204)).toEqual({
      kind: 'done',
      list: { items: [here, phone], nextCursor: 'more' },
      toast: { tone: 'success', text: 'Signed out Firefox on Linux' },
    });
  });

  it('keeps only this browser, with nothing more to load, when all others were signed out', () => {
    expect(afterSignOutAnswer(shown, others, 204)).toEqual({
      kind: 'done',
      list: { items: [here], nextCursor: null },
      toast: { tone: 'success', text: 'Signed out all other browsers' },
    });
  });

  it('says you are signed in nowhere else once all others were signed out', () => {
    const after = afterSignOutAnswer(shown, others, 204);

    expect(after.kind === 'done' && othersLine(after.list)).toBe('nowhere-else');
  });

  it('reloads the list without an error when the browser was already gone', () => {
    expect(afterSignOutAnswer(shown, one, 404)).toEqual({ kind: 'reload' });
  });

  it('keeps the browser and shows an error for any other answer', () => {
    expect(afterSignOutAnswer(shown, one, 500)).toEqual({
      kind: 'failed',
      toast: { tone: 'error', text: 'Firefox on Linux could not be signed out. Try again.' },
    });
  });

  it('keeps the other browsers and shows an error when the api could not be reached', () => {
    expect(afterSignOutAnswer(shown, others, undefined)).toEqual({
      kind: 'failed',
      toast: { tone: 'error', text: 'The other browsers could not be signed out. Try again.' },
    });
  });

  it('says how long to wait when the flood limit refused the sign-out', () => {
    const refused = { code: 'rate_limited', detail: 'Too many requests. Try again in 9 seconds.' };

    expect(afterSignOutAnswer(shown, one, 429, refused)).toEqual({
      kind: 'failed',
      toast: {
        tone: 'error',
        text: 'Firefox on Linux could not be signed out. Too many requests. Try again in 9 seconds.',
      },
    });
  });
});

describe('the line under the list of browsers', () => {
  it('offers to sign out all others when another browser is listed', () => {
    expect(othersLine({ items: [here, firefox], nextCursor: null })).toBe('sign-out-all');
  });

  it('offers to sign out all others when more browsers are still to load', () => {
    expect(othersLine({ items: [here], nextCursor: 'next' })).toBe('sign-out-all');
  });

  it('says you are signed in nowhere else when only this browser is left', () => {
    expect(othersLine({ items: [here], nextCursor: null })).toBe('nowhere-else');
  });
});

import { describe, expect, it } from 'vitest';
import {
  alreadyOnTeamAddress,
  passwordChangedAddress,
  setupDoneAddress,
  signInAddress,
} from './sign-in-address';

describe('the sign-in page address', () => {
  it('takes the page asked for along as next', () => {
    expect(signInAddress('/documents?page=2', false)).toBe('/sign-in?next=%2Fdocuments%3Fpage%3D2');
  });

  it('leaves next off for the home page and adds the session-ended note when asked', () => {
    expect(signInAddress('/', false)).toBe('/sign-in');
    expect(signInAddress('/', true)).toBe('/sign-in?expired=1');
  });

  it('fills in the owner’s email after setup', () => {
    expect(setupDoneAddress('jane+docs@acme.com')).toBe('/sign-in?email=jane%2Bdocs%40acme.com');
  });

  it('fills in the email of someone already on the team, from an invite', () => {
    expect(alreadyOnTeamAddress('Bo@Example.com')).toBe(
      '/sign-in?email=Bo%40Example.com&already-on-team=1',
    );
  });

  it('fills in the email of someone who just reset their password', () => {
    expect(passwordChangedAddress('Ann@Example.com')).toBe(
      '/sign-in?email=Ann%40Example.com&password-changed=1',
    );
  });
});

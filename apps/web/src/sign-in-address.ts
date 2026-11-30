import { cleanNext } from './clean-next';

/** The sign-in page's query flags: set by whatever sends a person there, read by the page. */
export const signInFlags = {
  /** Arrived from setup: the owner's email, to fill in. */
  email: 'email',
  /** Just signed out. */
  signedOut: 'signed-out',
  /** The session ended while a page was open. */
  expired: 'expired',
  /** Arrived from an invite whose email is already a user's (with `email` filled in). */
  alreadyOnTeam: 'already-on-team',
  /** Arrived from choosing a new password with a reset link (with `email` filled in). */
  passwordChanged: 'password-changed',
} as const;

/** Where signing out lands: the sign-in page with "You're signed out". */
export const signedOutAddress = `/sign-in?${signInFlags.signedOut}=1`;

/** Where setup's Continue lands: the sign-in page with the owner's email filled in. */
export function setupDoneAddress(email: string): string {
  return `/sign-in?${new URLSearchParams({ [signInFlags.email]: email }).toString()}`;
}

/** Where an invite for someone already on the team leads: sign-in with their email filled in. */
export function alreadyOnTeamAddress(email: string): string {
  const query = new URLSearchParams({
    [signInFlags.email]: email,
    [signInFlags.alreadyOnTeam]: '1',
  });
  return `/sign-in?${query.toString()}`;
}

/** Where a completed password reset leads: sign-in with the email filled in and "Password changed". */
export function passwordChangedAddress(email: string): string {
  const query = new URLSearchParams({
    [signInFlags.email]: email,
    [signInFlags.passwordChanged]: '1',
  });
  return `/sign-in?${query.toString()}`;
}

/**
 * The sign-in page's address for a signed-out visitor of `page` (path and query): the page goes
 * along as a cleaned `next`, left off for `/`. `ended` adds the "Your session ended" note.
 */
export function signInAddress(page: string, ended: boolean): string {
  const query = new URLSearchParams();
  const next = cleanNext(page);
  if (next !== '/') query.set('next', next);
  if (ended) query.set(signInFlags.expired, '1');
  const text = query.toString();
  return text === '' ? '/sign-in' : `/sign-in?${text}`;
}

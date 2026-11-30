import type { Middleware } from 'openapi-fetch';
import { isProblem, reactToProblem } from './problem-answer';
import { signInAddress } from '../../sign-in-address';

/** Where the browser is and how it leaves; the real page's by default. */
interface LeavingPage {
  here: () => { pathname: string; search: string };
  go: (address: string) => void;
}

const browserPage: LeavingPage = {
  here: () => window.location,
  go: (address) => {
    window.location.assign(address);
  },
};

/** Whether an api answer (`status` and its parsed `body`) says the session has ended (`401 not_signed_in`). */
export function isSessionEnded(status: number | undefined, body: unknown): boolean {
  return isProblem(status, body, 401, 'not_signed_in');
}

/** Sends the whole page to sign-in, with the current page as `next` and the "Your session ended" note. */
export function goToSignIn(page: LeavingPage = browserPage): void {
  const { pathname, search } = page.here();
  page.go(signInAddress(pathname + search, true));
}

/**
 * Part of the shared browser-side api client: when any call answers `401 not_signed_in`, the
 * session has ended, so the whole page goes to sign-in. Calls to the session itself (signing in
 * and out) handle their own answers.
 */
export function sendToSignInWhenSessionEnds(page: LeavingPage = browserPage): Middleware {
  return reactToProblem(
    401,
    'not_signed_in',
    () => {
      goToSignIn(page);
    },
    '/api/v1/session',
  );
}

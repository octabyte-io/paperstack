import { type Banner, Problem, troubleBanner } from './form-problem';
import { linkToken } from './link-token';
import type { SignedIn } from './signed-in';

/**
 * What `POST /api/v1/email-verification/confirm` answered: its status and problem body, or status
 * `0` with no body when the api didn't answer.
 */
export interface ConfirmAnswer {
  status: number;
  body?: unknown;
}

/** Sends a verify link's token to the api. */
export type Confirm = (token: string) => Promise<ConfirmAnswer>;

/** What the verify page shows. */
export type VerifyScreen =
  /** The "Verify email address" button, with a banner after a press that didn't work. */
  | { kind: 'ready'; banner?: Banner }
  /** "Your email is verified."; `refreshSignedIn` when this browser is signed in, so the notice goes. */
  | { kind: 'verified'; refreshSignedIn: boolean }
  | { kind: 'dead' }
  | { kind: 'already-verified' };

/** The server had a problem, didn't answer, or refused too many requests (`body`, its answer). */
const serverTrouble = (body: unknown) => troubleBanner("Verifying didn't work", body);

/** The verify page as it opens, and what pressing its button leads to. */
export interface VerifyPage {
  opening: VerifyScreen;
  press: () => Promise<VerifyScreen>;
}

/**
 * The verify page for the address's `#` part (`hash`) and whoever is signed in on this browser.
 * Opening it asks the api nothing, so a mail scanner that opens the link can't use it up; only
 * `press` sends the token to `confirm`. A missing token or a dead link reads "already verified"
 * instead to a signed-in user who is.
 */
export function verifyPage(
  hash: string,
  signedIn: SignedIn | undefined,
  confirm: Confirm,
): VerifyPage {
  const token = linkToken(hash);
  const dead: VerifyScreen = signedIn?.user.emailVerified
    ? { kind: 'already-verified' }
    : { kind: 'dead' };
  if (token === undefined) return { opening: dead, press: () => Promise.resolve(dead) };
  return {
    opening: { kind: 'ready' },
    async press() {
      const { status, body } = await confirm(token);
      if (status === 204) return { kind: 'verified', refreshSignedIn: signedIn !== undefined };
      const problem = Problem.safeParse(body).data;
      switch (problem?.code) {
        case 'verify_link_dead':
        case 'validation_failed':
          return dead;
        case 'too_many_attempts':
          return { kind: 'ready', banner: { tone: 'warning', title: problem.detail } };
        default:
          return { kind: 'ready', banner: serverTrouble(body) };
      }
    },
  };
}

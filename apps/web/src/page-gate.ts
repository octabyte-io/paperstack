import { cleanNext } from './clean-next';
import { signInAddress } from './sign-in-address';
import type { SignedIn } from './signed-in';

/**
 * What the api said about setup, that PaperStack is being restored (`503 being_restored`), or that
 * it could not be reached in time.
 */
export type SetupAnswer = { done: boolean } | 'restoring' | 'unreachable';

/**
 * What the api said about the visitor's session, that PaperStack is being restored, or that it
 * could not be reached in time.
 */
export type MeAnswer = { signedIn: SignedIn } | 'signed-out' | 'restoring' | 'unreachable';

/** One page request, as far as the gate cares. */
export interface PageVisit {
  path: string;
  /** The query string, with its `?` (or empty). */
  search: string;
  /** Whether the browser sent a session cookie (it may still be refused). */
  sentSessionCookie: boolean;
  /** Asks the api who is signed in, with this visitor's cookie. */
  askMe: () => Promise<MeAnswer>;
}

/** What to do with one request. */
export type GateDecision =
  | { kind: 'through'; signedIn?: SignedIn }
  | { kind: 'redirect'; to: string }
  | { kind: 'cant-reach' }
  | { kind: 'being-restored' };

const through: GateDecision = { kind: 'through' };

/** Pages anyone can see, before setup and signed out, that never need the api's answer. */
const openPages = new Set(['/status', '/licenses', '/server-unreachable', '/being-restored']);

/** Paths that never need the api's answer: the open pages, the api itself and assets. */
function isAlwaysOpen(path: string): boolean {
  if (openPages.has(path) || path === '/api' || path.startsWith('/api/')) return true;
  if (path.startsWith('/_next/') || path.startsWith('/__nextjs')) return true;
  // Top-level files such as /favicon.ico or /robots.txt; deeper paths are always gated.
  return path.lastIndexOf('/') === 0 && path.includes('.');
}

/** The setup part of the decision, or `undefined` when the page moves on to the sign-in check. */
function decideSetup(path: string, setup: SetupAnswer): GateDecision | undefined {
  if (setup === 'unreachable') return { kind: 'cant-reach' };
  if (setup === 'restoring') return { kind: 'being-restored' };
  if (path === '/setup') return setup.done ? { kind: 'redirect', to: '/' } : through;
  return setup.done ? undefined : { kind: 'redirect', to: '/setup' };
}

/**
 * Pages anyone may open once setup is done, signed in or not: the email link pages (/invite,
 * /verify-email, /reset-password) and /forgot-password. They still learn who is signed in.
 */
const anyonePages = new Set(['/invite', '/verify-email', '/forgot-password', '/reset-password']);

/**
 * The sign-in part of the decision: every page needs sign-in except `/sign-in` itself, the link
 * pages (`/invite`, `/verify-email`, `/reset-password`) and `/forgot-password`, which anyone may
 * open and which still learn who is signed in.
 */
async function decideSignIn(page: PageVisit): Promise<GateDecision> {
  const me = await page.askMe();
  if (me === 'unreachable') return { kind: 'cant-reach' };
  if (me === 'restoring') return { kind: 'being-restored' };
  if (anyonePages.has(page.path))
    return me === 'signed-out' ? through : { kind: 'through', signedIn: me.signedIn };
  if (page.path === '/sign-in') {
    if (me === 'signed-out') return through;
    return { kind: 'redirect', to: cleanNext(new URLSearchParams(page.search).get('next')) };
  }
  if (me === 'signed-out') {
    // A cookie the api refused belonged to a session that ended.
    return { kind: 'redirect', to: signInAddress(page.path + page.search, page.sentSessionCookie) };
  }
  return { kind: 'through', signedIn: me.signedIn };
}

/**
 * The page gate, run by the proxy on every page request. On a fresh install every page goes to
 * /setup; once setup is done /setup goes to /, and every other page needs sign-in: signed-out
 * visitors go to /sign-in (with the page they asked for as `next`), signed-in visitors of /sign-in
 * go on to `next`, and /invite, /verify-email, /reset-password and /forgot-password let everyone through. It asks the api about setup (`askSetup`) on each page request until it hears
 * done, then remembers that for the life of the process; it asks who is signed in every time.
 * While the api says PaperStack is being restored, every page shows the being-restored page.
 */
export function createPageGate<Visit extends PageVisit>(
  askSetup: (page: Visit) => Promise<SetupAnswer>,
): (page: Visit) => Promise<GateDecision> {
  let knownDone = false;
  return async (page) => {
    if (isAlwaysOpen(page.path)) return through;
    const setup = knownDone ? { done: true } : await askSetup(page);
    if (typeof setup === 'object' && setup.done) knownDone = true;
    return decideSetup(page.path, setup) ?? (await decideSignIn(page));
  };
}

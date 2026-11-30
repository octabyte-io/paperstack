import type { Toast } from '@paperstack/ui/components/toast';
import type { ComponentProps } from 'react';
import { type BrowserNames, browserLabel } from './browser-label';
import { rateLimitedText } from './form-problem';

/** A browser listed on the Profile, as far as signing it out needs. */
export interface ListedBrowser extends BrowserNames {
  id: string;
  /** Whether it is the browser asking (this browser), which is never signed out from here. */
  current: boolean;
}

/** The browsers the Profile lists so far, and where the next page starts (`null` when none). */
interface ListedBrowsers<B extends ListedBrowser> {
  items: B[];
  nextCursor: string | null;
}

/** What the user asked to sign out: one other browser, or every browser but this one. */
export type SignOutTarget<B extends ListedBrowser = ListedBrowser> =
  { kind: 'one'; browser: B } | { kind: 'others' };

/** A short note for the toast after a sign-out, good or bad. */
export interface SignOutToast {
  tone: NonNullable<ComponentProps<typeof Toast>['tone']>;
  text: string;
}

/** Everything said about a sign-out target, and what it leaves on the list once it succeeded. */
function aboutTarget<B extends ListedBrowser>(target: SignOutTarget<B>) {
  if (target.kind === 'one') {
    const label = browserLabel(target.browser);
    return {
      question: `Sign out ${label}?`,
      description: 'That browser will need to sign in again.',
      signedOut: `Signed out ${label}`,
      failed: `${label} could not be signed out.`,
      after: ({ items, nextCursor }: ListedBrowsers<B>): ListedBrowsers<B> => ({
        items: items.filter((browser) => browser.id !== target.browser.id),
        nextCursor,
      }),
    };
  }
  return {
    question: 'Sign out all other browsers?',
    description: 'Every browser but this one will need to sign in again.',
    signedOut: 'Signed out all other browsers',
    failed: 'The other browsers could not be signed out.',
    // Only this browser is left, so no page is left to load either.
    after: ({ items }: ListedBrowsers<B>): ListedBrowsers<B> => ({
      items: items.filter((browser) => browser.current),
      nextCursor: null,
    }),
  };
}

/** The confirm pop-up's question ("Sign out Chrome on Android?") and the line under it. */
export function signOutConfirm(target: SignOutTarget): { question: string; description: string } {
  const { question, description } = aboutTarget(target);
  return { question, description };
}

/**
 * What the Profile does once the api answered a sign-out (`status` is `undefined` when it couldn't
 * be reached): `204` leaves the signed-out browser(s) off the list with a success toast; `404`
 * means it had already ended, so the list is reloaded quietly; anything else keeps the list as it
 * is with an error toast, saying how long to wait when `body` is the flood limit's refusal.
 */
export function afterSignOutAnswer<B extends ListedBrowser>(
  shown: ListedBrowsers<B>,
  target: SignOutTarget<B>,
  status: number | undefined,
  body?: unknown,
):
  | { kind: 'done'; list: ListedBrowsers<B>; toast: SignOutToast }
  | { kind: 'reload' }
  | { kind: 'failed'; toast: SignOutToast } {
  const about = aboutTarget(target);
  if (status === 204) {
    return {
      kind: 'done',
      list: about.after(shown),
      toast: { tone: 'success', text: about.signedOut },
    };
  }
  if (status === 404) return { kind: 'reload' };
  const why = rateLimitedText(body) ?? 'Try again.';
  return { kind: 'failed', toast: { tone: 'error', text: `${about.failed} ${why}` } };
}

/**
 * What shows under the list: "Sign out all other browsers" while any other browser is signed in
 * (listed, or on a page not loaded yet: this browser is always on the first), otherwise the line
 * saying you're signed in nowhere else.
 */
export function othersLine({
  items,
  nextCursor,
}: ListedBrowsers<ListedBrowser>): 'sign-out-all' | 'nowhere-else' {
  return nextCursor !== null || items.some((browser) => !browser.current)
    ? 'sign-out-all'
    : 'nowhere-else';
}

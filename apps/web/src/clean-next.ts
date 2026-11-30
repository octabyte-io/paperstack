// Stands in for the page's own origin: only whether `next` stays on it matters.
const here = 'http://paperstack.invalid';

/** Pages it makes no sense to land on after signing in. */
const notAfterSignIn = ['/sign-in', '/setup'];

/**
 * The page to go to after signing in, from a `next` value anyone can put in a link. It must be a
 * path on this site (one leading `/`, not `//` or `/\`, still on this origin once parsed), at most
 * 2,000 characters, and not the sign-in or setup page. Anything else gives `/`, so PaperStack
 * can't be used to send people to another site. Used by the proxy and again in the browser.
 */
export function cleanNext(next: string | null | undefined): string {
  if (!next || next.length > 2000 || !next.startsWith('/')) return '/';
  if (next.startsWith('//') || next.startsWith('/\\')) return '/';
  let url: URL;
  try {
    url = new URL(next, here);
  } catch {
    return '/';
  }
  if (url.origin !== here) return '/';
  const lands = (page: string) => url.pathname === page || url.pathname.startsWith(`${page}/`);
  return notAfterSignIn.some(lands) ? '/' : next;
}

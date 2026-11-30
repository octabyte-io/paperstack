// The welcome card on Documents is shown while its marker is in the address: joining with an
// invite lands there with it, and closing the card removes it. So the card survives reloads until
// closed and never comes back on a later sign-in.

const marker = 'welcome';

/** Where joining with an invite lands: Documents, with the welcome marker. */
export const welcomeAddress = `/?${marker}=1`;

/** Whether a page's query (as Next.js hands it to the page) carries the welcome marker. */
export function showsWelcome(query: Record<string, string | string[] | undefined>): boolean {
  return query[marker] !== undefined;
}

/** The address `href` (absolute) without the marker, as a path for `history.replaceState`. */
export function withoutWelcome(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(marker);
  return url.pathname + url.search + url.hash;
}

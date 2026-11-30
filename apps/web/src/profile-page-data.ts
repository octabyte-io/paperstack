import type { AccessTokenPage } from '@/access-tokens';
import { visitorRequest } from '@/ask-as-visitor';
import { createApiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/schema.gen';
import { settings } from '@/settings';

/** One browser the user is signed in on (one of their sessions), as `GET /api/v1/sessions` lists it. */
export type SignedInBrowser = components['schemas']['SessionSummary'];

/** One page of the browsers the user is signed in on: this browser first, then the most recently active. */
export type SignedInBrowserPage = components['schemas']['SessionPage'];

/** What a Profile list's first page load gives: the page, or why there is none. */
type FirstPage<Page> = Page | 'signed-out' | 'failed';

/**
 * Asks the api with `ask`, on the private network and as the visitor (`asVisitor`), for the first
 * page of a Profile list. `'signed-out'` when the session ended meanwhile; `'failed'` when the api
 * can't answer.
 */
async function loadFirstPage<Page>(
  ask: (
    client: ReturnType<typeof createApiClient>,
    asVisitor: Awaited<ReturnType<typeof visitorRequest>>,
  ) => Promise<{ data?: Page; response: Response }>,
): Promise<FirstPage<Page>> {
  const asVisitor = await visitorRequest();
  try {
    const { data, response } = await ask(createApiClient(settings().API_INTERNAL_URL), asVisitor);
    if (response.status === 401) return 'signed-out';
    return data ?? 'failed';
  } catch {
    return 'failed';
  }
}

/** The first page of the browsers the visitor is signed in on (see {@link loadFirstPage}). */
export function loadSignedInBrowsers(): Promise<FirstPage<SignedInBrowserPage>> {
  return loadFirstPage((client, asVisitor) => client.GET('/api/v1/sessions', asVisitor));
}

/** The first page of the visitor's own access tokens (see {@link loadFirstPage}). */
export function loadAccessTokens(): Promise<FirstPage<AccessTokenPage>> {
  return loadFirstPage((client, asVisitor) => client.GET('/api/v1/access-tokens', asVisitor));
}

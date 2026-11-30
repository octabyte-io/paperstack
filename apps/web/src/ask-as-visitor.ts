import { headers } from 'next/headers';
import { createApiClient } from '@/lib/api/client';
import type { LoadRefusal } from '@/page-load';
import { settings } from '@/settings';
import { headersForApi } from '@/visitor';

/**
 * How a page asks the api as the visitor: never cached, with the visitor's own headers. (A type,
 * not an interface: the api client's request options take it only with an implied index.)
 */
export type AsVisitor = { cache: 'no-store'; headers: Headers };

/**
 * The request options that make a page's api call, on the private network, go as the visitor:
 * never cached, with their cookie and the visitor web decided at the door (see `headersForApi`).
 */
export async function visitorRequest(): Promise<AsVisitor> {
  const incoming = await headers();
  return {
    cache: 'no-store',
    headers: headersForApi(incoming, { protocol: 'http:', host: incoming.get('host') ?? '' }),
  };
}

/**
 * Makes one api call for a page, on the private network and as the visitor (`ask` gets the client
 * and the request options to pass on), and answers its data. `'signed-out'` when the session ended
 * meanwhile, `'not-allowed'` when the visitor's role may not make the call, `'failed'` when the api
 * can't answer.
 */
export async function askAsVisitor<Data>(
  ask: (
    api: ReturnType<typeof createApiClient>,
    init: AsVisitor,
  ) => Promise<{ data?: Data; response: Response }>,
): Promise<Data | LoadRefusal> {
  const init = await visitorRequest();
  try {
    const { data, response } = await ask(createApiClient(settings().API_INTERNAL_URL), init);
    if (response.status === 401) return 'signed-out';
    if (response.status === 403) return 'not-allowed';
    return data ?? 'failed';
  } catch {
    return 'failed';
  }
}

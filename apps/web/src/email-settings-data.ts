import { headers } from 'next/headers';
import { createApiClient } from '@/lib/api/client';
import type { paths } from '@/lib/api/schema.gen';
import type { LoadRefusal } from '@/page-load';
import { settings } from '@/settings';
import { headersForApi, visitorAddress } from '@/visitor';

/** Whether email is set up and, when it is, the settings the api read from `.env`. */
type EmailState = paths['/api/v1/email']['get']['responses'][200]['content']['application/json'];

/** The email settings the api is using, when email is set up. */
export type EmailSettings = Extract<EmailState, { setUp: true }>['settings'];

/** What the Email settings page shows: the api's answer and the address the page was opened on. */
export interface EmailPageData {
  email: EmailState;
  /** `scheme://host[:port]` the visitor opened the page on, to compare with the public address. */
  openedOn: string;
}

/**
 * Asks the api, on the private network and as the visitor, whether email is set up and with which
 * settings. `'signed-out'` when the session ended meanwhile, `'not-allowed'` when the visitor's
 * role may not see email settings, `'failed'` when the api can't answer.
 */
export async function loadEmailPage(): Promise<EmailPageData | LoadRefusal> {
  const incoming = await headers();
  const own = { protocol: 'http:', host: incoming.get('host') ?? '' };
  try {
    const { data, response } = await createApiClient(settings().API_INTERNAL_URL).GET(
      '/api/v1/email',
      { cache: 'no-store', headers: headersForApi(incoming, own) },
    );
    if (response.status === 401) return 'signed-out';
    if (response.status === 403) return 'not-allowed';
    return data ? { email: data, openedOn: visitorAddress(incoming, own) } : 'failed';
  } catch {
    return 'failed';
  }
}

import createClient, { type Client } from 'openapi-fetch';
import { reloadWhenBeingRestored } from './being-restored';
import { refreshPageWhenNotAllowed } from './not-allowed';
import { noteRateLimits, wordRateLimits } from './rate-limited';
import type { paths } from './schema.gen';
import { sendToSignInWhenSessionEnds } from './session-ended';

/**
 * A client typed from the api's OpenAPI document. On the server, pass the api's internal address
 * (`API_INTERNAL_URL`). In the browser, leave it out: it calls `/api` on the page's own address and
 * is the one shared browser-side client, which sends the person to sign-in when their session has
 * ended, soft-refreshes the page when their role no longer allows a call, words a flood-limit
 * refusal with its wait, and reloads the page (to show the being-restored page) while PaperStack is
 * being restored. On the server, it notes a flood-limit refusal for the page's error spot
 * (see `rateLimitMet`).
 */
export function createApiClient(baseUrl?: string): Client<paths> {
  const client = createClient<paths>({ baseUrl });
  if (baseUrl === undefined)
    client.use(
      sendToSignInWhenSessionEnds(),
      refreshPageWhenNotAllowed(),
      wordRateLimits(),
      reloadWhenBeingRestored(),
    );
  else client.use(noteRateLimits());
  return client;
}

/** Options for a server-side check of the api: never cached, given up on after 2 seconds. */
export function quickCheck() {
  return { cache: 'no-store', signal: AbortSignal.timeout(2000) } as const;
}

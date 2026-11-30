// Access tokens in `pnpm smoke` (scripts/smoke.ts): the signed-in owner makes a `documents:read`
// token through the api, then the cookie is dropped and `GET /api/v1/documents` is called through the
// web port with only the `Authorization: Bearer` header, the way a self-hoster's script would. It
// lists an earlier upload, and still does after the api restarts. Once revoked, the token gets
// `401` with a `WWW-Authenticate: Bearer` challenge. The Owner's own token is refused by the System
// queue api (`403 not_for_access_tokens`), which answers the Owner's browser session.
import { expectEqual, get, post, remove, step, webUrl } from './smoke-http.ts';

/** The token the steps before the restart made, to use and revoke after it. */
export interface MadeToken {
  id: string;
  token: string;
}

interface Called {
  status: number;
  wwwAuthenticate: string | null;
  body: string;
}

/** `GET <path>` through the web port with only the Bearer header, never a cookie. */
async function callWithToken(token: string, path = '/api/v1/documents'): Promise<Called> {
  const response = await fetch(`${webUrl}${path}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  });
  return {
    status: response.status,
    wwwAuthenticate: response.headers.get('www-authenticate'),
    body: await response.text(),
  };
}

/** The token lists the documents (`200`), `documentId` among them. */
async function listsDocument(token: string, documentId: string): Promise<void> {
  const called = await callWithToken(token);
  expectEqual(called.status, 200, 'GET /api/v1/documents status');
  const ids = (JSON.parse(called.body) as { items: { id: string }[] }).items.map(({ id }) => id);
  expectEqual(ids.includes(documentId), true, `${documentId} listed`);
}

/**
 * Makes a 30-day token named `name` holding `scopes` as `owner` (signed in with `cookie`), through
 * the api the way the Profile page does.
 */
export async function makeToken(
  owner: { password: string },
  cookie: string,
  { name, scopes }: { name: string; scopes: string[] },
): Promise<MadeToken> {
  const made: MadeToken = { id: '', token: '' };
  // Sent once: trying again would make a second token, or be refused for the name.
  await step(
    `POST /api/v1/access-tokens makes a ${scopes.join(' ')} token for 30 days`,
    async () => {
      const answer = await post(
        '/api/v1/access-tokens',
        { name, scopes, expiry: { days: 30 }, currentPassword: owner.password },
        cookie,
      );
      expectEqual(answer.status, 201, 'POST /api/v1/access-tokens status');
      const { id, token } = JSON.parse(answer.body) as MadeToken;
      made.id = id;
      made.token = token;
    },
    0,
  );
  return made;
}

/**
 * Makes a 30-day `documents:read` token as `owner` (signed in with `cookie`), and checks it lists
 * `documentId` with only the Bearer header, while the System queue api refuses it.
 */
export async function tokenListsDocuments(
  owner: { password: string },
  cookie: string,
  documentId: string,
): Promise<MadeToken> {
  const made = await makeToken(owner, cookie, {
    name: 'Smoke backup script',
    scopes: ['documents:read'],
  });
  await step(
    'GET /api/v1/documents with only the Bearer header answers 200, listing an earlier upload',
    () => listsDocument(made.token, documentId),
  );
  await step(
    'GET /api/v1/system/queues answers the Owner signed in, and refuses their token (403 not_for_access_tokens)',
    async () => {
      expectEqual((await get('/api/v1/system/queues', cookie)).status, 200, 'session status');
      const refused = await callWithToken(made.token, '/api/v1/system/queues');
      expectEqual(
        { status: refused.status, code: (JSON.parse(refused.body) as { code?: unknown }).code },
        { status: 403, code: 'not_for_access_tokens' },
        'token refusal',
      );
    },
  );
  return made;
}

/**
 * After the api restarts the token still lists `documentId`; then `cookie`'s holder revokes it, and
 * it gets `401 invalid_token` with the Bearer challenge.
 */
export async function tokenOutlivesRestartUntilRevoked(
  cookie: string,
  made: MadeToken,
  documentId: string,
): Promise<void> {
  await step('the access token still lists the documents after the api restarts', () =>
    listsDocument(made.token, documentId),
  );
  await step('DELETE /api/v1/access-tokens/{id} revokes the token', async () => {
    const revoked = await remove(`/api/v1/access-tokens/${made.id}`, cookie);
    expectEqual(revoked.status, 204, 'DELETE /api/v1/access-tokens/{id} status');
  });
  await step('the revoked token gets 401 invalid_token with WWW-Authenticate: Bearer', async () => {
    const called = await callWithToken(made.token);
    expectEqual(
      {
        status: called.status,
        wwwAuthenticate: called.wwwAuthenticate,
        code: (JSON.parse(called.body) as { code?: unknown }).code,
      },
      {
        status: 401,
        wwwAuthenticate: 'Bearer realm="paperstack", error="invalid_token"',
        code: 'invalid_token',
      },
      'answer to the revoked token',
    );
  });
}

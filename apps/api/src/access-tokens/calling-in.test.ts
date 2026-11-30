import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { addDocuments } from '../testing/documents.js';
import { limitDocument, limitFolder } from '../testing/folder-access.js';
import { TestClock } from '../testing/test-clock.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, deactivateMembership, signIn } from '../testing/users.js';
import { makeToken } from './token-format.js';

const now = new Date('2026-06-01T10:00:00.000Z');

const invalidToken = {
  status: 401,
  wwwAuthenticate: 'Bearer realm="paperstack", error="invalid_token"',
  body: {
    type: 'about:blank',
    title: 'Unauthorized',
    status: 401,
    code: 'invalid_token',
    detail: "This access token isn't valid. It may be mistyped, expired or revoked.",
  },
};

const invalidRequest = {
  status: 400,
  wwwAuthenticate: 'Bearer realm="paperstack", error="invalid_request"',
  body: {
    type: 'about:blank',
    title: 'Bad Request',
    status: 400,
    code: 'invalid_request',
    detail: 'The Authorization header must be `Bearer <access token>`.',
  },
};

describe('calling the api with an access token', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const clock = new TestClock();
  /** Mo Diaz, a Member, signed in on a browser too. */
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;

  beforeAll(async () => {
    clock.set(now);
    harness = await startUploadHarness({ clock });
    member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    memberCookie = await signIn(harness.url, member);
  });

  beforeEach(async () => {
    clock.set(now);
    await harness.sql('truncate access_tokens');
    await harness.sql(`update memberships set role = 'member', deactivated_at = null
                       where id = '${member.membershipId}'`);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Calls `path` with `headers`: status, the headers that matter here, and the body. */
  async function call(path: string, headers: Record<string, string> = {}, init: RequestInit = {}) {
    const response = await fetch(`${harness.url}${path}`, { ...init, headers });
    const text = await response.text();
    return {
      status: response.status,
      wwwAuthenticate: response.headers.get('www-authenticate'),
      cookies: response.headers.getSetCookie(),
      body: (text ? JSON.parse(text) : undefined) as unknown,
    };
  }

  /** What a refusal shows: status, `WWW-Authenticate` and body. */
  const refusal = async (path: string, headers: Record<string, string>) => {
    const { status, wwwAuthenticate, body } = await call(path, headers);
    return { status, wwwAuthenticate, body };
  };

  const memberToken = (options: Parameters<typeof addAccessToken>[2] = {}) =>
    addAccessToken(harness.databaseUrl, member.membershipId, options);

  describe('reading the header', () => {
    it("acts as the token's user in its organization, never cached", async () => {
      const { token } = await memberToken();

      const response = await fetch(`${harness.url}/api/v1/me`, { headers: bearer(token) });

      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toMatchObject({
        user: { id: member.userId, email: member.email },
        membership: { id: member.membershipId, role: 'member' },
      });
    });

    it('reads the Bearer scheme in any case', async () => {
      const { token } = await memberToken();

      for (const scheme of ['bearer', 'BEARER', 'bEaReR']) {
        expect((await call('/api/v1/me', { authorization: `${scheme} ${token}` })).status).toBe(
          200,
        );
      }
    });

    it('ignores other schemes, so a cookie behind basic auth still works', async () => {
      const basic = { authorization: 'Basic YWxpOnNlY3JldA==' };

      expect((await call('/api/v1/me', { ...basic, cookie: memberCookie })).status).toBe(200);
      expect(await refusal('/api/v1/me', basic)).toMatchObject({
        status: 401,
        body: { code: 'not_signed_in' },
      });
    });

    it('never reads a token in the address', async () => {
      const { token } = await memberToken();

      expect(await refusal(`/api/v1/me?access_token=${token}`, {})).toMatchObject({
        status: 401,
        body: { code: 'not_signed_in' },
      });
    });

    it.each([
      ['no value', 'Bearer'],
      ['only spaces after it', 'Bearer   '],
      ['two values', 'Bearer pst_one pst_two'],
      ['two tokens joined by a comma', 'Bearer pst_one, Bearer pst_two'],
    ])('answers 400 invalid_request to Bearer with %s', async (_, authorization) => {
      expect(await refusal('/api/v1/me', { authorization })).toEqual(invalidRequest);
    });

    it('answers 400 invalid_request to two Authorization headers', async () => {
      const { token } = await memberToken();

      const answer = await new Promise<{ status?: number; wwwAuthenticate?: string }>(
        (resolve, reject) => {
          const url = new URL('/api/v1/me', harness.url);
          const sent = httpRequest(
            url,
            {
              // Given as a list, the headers go out as they are, a host and both tokens.
              headers: [
                ...['host', url.host],
                ...['authorization', `Bearer ${token}`, 'authorization', `Bearer ${token}`],
              ],
            },
            (response) => {
              response.resume();
              resolve({
                status: response.statusCode,
                wwwAuthenticate: response.headers['www-authenticate'],
              });
            },
          );
          sent.on('error', reject);
          sent.end();
        },
      );

      expect(answer).toEqual({
        status: 400,
        wwwAuthenticate: invalidRequest.wwwAuthenticate,
      });
    });

    it('lets a public endpoint ignore the header, as it ignores the cookie', async () => {
      expect((await call('/api/v1/setup', { authorization: 'Bearer' })).status).toBe(200);
      expect((await call('/api/v1/setup', bearer('pst_wrong'))).status).toBe(200);
    });
  });

  describe('checking the token', () => {
    /** A working token with one character changed, so its checksum no longer fits. */
    const mistyped = (token: string) =>
      `${token.slice(0, 10)}${token.charAt(10) === 'a' ? 'b' : 'a'}${token.slice(11)}`;

    it('answers one identical 401 invalid_token for a mistyped, made-up or bad-checksum token', async () => {
      const { token } = await memberToken();
      const badChecksum = `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`;

      for (const wrong of [mistyped(token), makeToken(), badChecksum, 'not-a-token', 'pst_']) {
        expect(await refusal('/api/v1/me', bearer(wrong))).toEqual(invalidToken);
      }
    });

    it('works one second before the token expires, and is refused one second after', async () => {
      const { token } = await memberToken({ expiresAt: '2026-06-08T10:00:00.000Z' });

      clock.set(new Date('2026-06-08T09:59:59.000Z'));
      expect((await call('/api/v1/me', bearer(token))).status).toBe(200);
      clock.set(new Date('2026-06-08T10:00:01.000Z'));
      expect(await refusal('/api/v1/me', bearer(token))).toEqual(invalidToken);
    });

    it("refuses a token whose user's membership is no longer active, the same way", async () => {
      const { token } = await memberToken();
      await deactivateMembership(harness.databaseUrl, member.membershipId);

      expect(await refusal('/api/v1/me', bearer(token))).toEqual(invalidToken);
    });

    it('turns a bad-checksum token away without looking anything up', async () => {
      const { token } = await memberToken();
      const pg = await import('pg');
      const locker = new pg.default.Client({ connectionString: harness.databaseUrl });
      await locker.connect();
      try {
        // While nothing can read the tokens, only a call that reads none can be answered.
        await locker.query('begin');
        await locker.query('lock table access_tokens in access exclusive mode');

        expect(await refusal('/api/v1/me', bearer(mistyped(token)))).toEqual(invalidToken);
        const lookingUp = fetch(`${harness.url}/api/v1/me`, {
          headers: bearer(makeToken()),
          signal: AbortSignal.timeout(500),
        });
        await expect(lookingUp).rejects.toThrow();
      } finally {
        await locker.query('rollback');
        await locker.end();
      }
    });

    it('sends WWW-Authenticate with the realm on not_signed_in', async () => {
      expect(await refusal('/api/v1/me', {})).toEqual({
        status: 401,
        wwwAuthenticate: 'Bearer realm="paperstack"',
        body: {
          type: 'about:blank',
          title: 'Unauthorized',
          status: 401,
          code: 'not_signed_in',
          detail: 'Sign in to continue.',
        },
      });
    });
  });

  describe('a token sent with a cookie', () => {
    it("wins: the call is the token's user's, and the cookie is left alone", async () => {
      const { token } = await addAccessToken(harness.databaseUrl, harness.owner.membershipId);

      const answer = await call('/api/v1/me', { ...bearer(token), cookie: memberCookie });

      expect(answer).toMatchObject({ status: 200, body: { user: { id: harness.owner.userId } } });
      expect(answer.cookies).toEqual([]);
    });

    it('when failing, never falls back to the cookie, nor extends or clears it', async () => {
      // Last seen over an hour ago, so a visit with the cookie alone would extend it.
      await harness.sql(`update sessions set last_seen_at = '2026-06-01T08:00:00Z'
                         where user_id = '${member.userId}'`);
      const before = await harness.sql(
        `select expires_at, last_seen_at from sessions where user_id = '${member.userId}'`,
      );

      const answer = await call('/api/v1/me', { ...bearer(makeToken()), cookie: memberCookie });

      expect({ ...answer, cookies: undefined }).toMatchObject(invalidToken);
      expect(answer.cookies).toEqual([]);
      expect(
        await harness.sql(
          `select expires_at, last_seen_at from sessions where user_id = '${member.userId}'`,
        ),
      ).toEqual(before);
    });
  });

  describe('scope, then role, then levels', () => {
    it("can't edit a document its user may only view, even with documents:write", async () => {
      const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      await limitDocument(harness.url, harness.cookie, id, [
        { userId: member.userId, level: 'view' },
      ]);
      const { token } = await memberToken({ scopes: ['documents:write'] });

      expect((await call(`/api/v1/documents/${id}`, bearer(token))).status).toBe(200);
      const edit = await call(
        `/api/v1/documents/${id}`,
        { ...bearer(token), 'content-type': 'application/json' },
        { method: 'PATCH', body: JSON.stringify({ title: 'Renamed by a script' }) },
      );
      const asInBrowser = await call(
        `/api/v1/documents/${id}`,
        { cookie: memberCookie, 'content-type': 'application/json' },
        { method: 'PATCH', body: JSON.stringify({ title: 'Renamed in a browser' }) },
      );

      expect(edit.status).toBe(403);
      expect(edit).toEqual({ ...asInBrowser, cookies: [] });
    });

    it("can't see a folder hidden from its user", async () => {
      const folder = await call(
        '/api/v1/folders',
        { cookie: harness.cookie, 'content-type': 'application/json' },
        { method: 'POST', body: JSON.stringify({ name: 'HR', parentId: null }) },
      );
      const hr = (folder.body as { id: string }).id;
      await limitFolder(harness.url, harness.cookie, hr, []);
      const { token } = await memberToken({ scopes: ['documents:write'] });

      expect(await refusal(`/api/v1/documents?folder=${hr}`, bearer(token))).toMatchObject({
        status: 404,
        body: { code: 'folder_not_found' },
      });
    });

    it('keeps working with only Viewer reach once its Member is lowered, and gets it back when raised', async () => {
      const { token } = await memberToken({ scopes: ['tags:write'] });
      const makeTag = (name: string) =>
        call(
          '/api/v1/tags',
          { ...bearer(token), 'content-type': 'application/json' },
          { method: 'POST', body: JSON.stringify({ name }) },
        );
      const setRole = (role: string) =>
        harness.sql(`update memberships set role = '${role}' where id = '${member.membershipId}'`);

      await setRole('viewer');
      expect((await call('/api/v1/tags', bearer(token))).status).toBe(200);
      expect(await makeTag('Invoices')).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });

      await setRole('member');
      expect((await makeTag('Invoices')).status).toBe(201);
    });
  });
});

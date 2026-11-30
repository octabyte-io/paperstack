import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makePluginToken, makeToken } from '../access-tokens/token-format.js';
import { linkHash } from '../database/link-token.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { addDocuments } from '../testing/documents.js';
import { addPluginToken, approveScopes } from '../testing/plugin-tokens.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { TestClock } from '../testing/test-clock.js';
import { startUploadHarness } from '../testing/upload-harness.js';

const now = new Date('2026-06-01T10:00:00.000Z');

/** The one 401 every token that isn't working gets, access token or plugin token. */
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

describe('calling the api with a plugin token', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const clock = new TestClock();
  const logger = new RecordingLogger();
  const plugins = TestPluginsFolder.make();

  beforeAll(async () => {
    clock.set(now);
    await plugins.add('robot', { manifest: testManifest('robot', { displayName: 'Robot' }) });
    harness = await startUploadHarness({ clock, logger, env: { PLUGINS_PATH: plugins.path } });
  });

  beforeEach(async () => {
    clock.set(now);
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Calls `path` with `headers`: status, `WWW-Authenticate` and the body. */
  async function call(path: string, headers: Record<string, string>, init: RequestInit = {}) {
    const response = await fetch(`${harness.url}${path}`, { ...init, headers });
    const text = await response.text();
    return {
      status: response.status,
      wwwAuthenticate: response.headers.get('www-authenticate'),
      body: (text ? JSON.parse(text) : undefined) as unknown,
    };
  }

  const titlesOf = (body: unknown) =>
    (body as { items: { title: string }[] }).items.map(({ title }) => title).sort();

  describe('the token', () => {
    it('is psp_ with a checksum, and only its hash is stored, apart from access tokens', async () => {
      const token = await addPluginToken(harness);

      expect(token).toMatch(/^psp_[0-9A-Za-z]{49}$/u);
      expect(await harness.sql('select token_hash from plugin_tokens')).toEqual([
        { token_hash: linkHash(token) },
      ]);
      expect(await harness.sql('select id from access_tokens')).toEqual([]);
    });

    it('lasts one hour: it works one second before and is refused one second after', async () => {
      const token = await addPluginToken(harness);

      clock.set(new Date('2026-06-01T10:59:59.000Z'));
      expect((await call('/api/v1/documents', bearer(token))).status).toBe(200);
      clock.set(new Date('2026-06-01T11:00:01.000Z'));
      expect(await call('/api/v1/documents', bearer(token))).toEqual(invalidToken);
    });

    it('answers a mistyped, made-up or expired plugin token the same 401 as a bad access token', async () => {
      const token = await addPluginToken(harness);
      const mistyped = `${token.slice(0, 10)}${token.charAt(10) === 'a' ? 'b' : 'a'}${token.slice(11)}`;
      const badAccessToken = await call('/api/v1/documents', bearer(makeToken()));
      clock.set(new Date('2026-06-01T12:00:00.000Z'));

      expect(badAccessToken).toEqual(invalidToken);
      for (const wrong of [mistyped, makePluginToken(), token, 'psp_', 'xyz_token']) {
        expect(await call('/api/v1/documents', bearer(wrong))).toEqual(invalidToken);
      }
    });

    it('turns a token of neither kind away without looking anything up', async () => {
      const pg = await import('pg');
      const locker = new pg.default.Client({ connectionString: harness.databaseUrl });
      await locker.connect();
      try {
        // While nothing can read either kind of token, only a call that reads none is answered.
        await locker.query('begin');
        await locker.query('lock table access_tokens, plugin_tokens in access exclusive mode');
        const otherStart = makePluginToken().replace('psp_', 'psx_');

        expect(await call('/api/v1/documents', bearer(otherStart))).toEqual(invalidToken);
        const lookingUp = fetch(`${harness.url}/api/v1/documents`, {
          headers: bearer(makePluginToken()),
          signal: AbortSignal.timeout(500),
        });
        await expect(lookingUp).rejects.toThrow();
      } finally {
        await locker.query('rollback');
        await locker.end();
      }
    });

    it('never reaches an api log line', async () => {
      const token = await addPluginToken(harness);
      await call('/api/v1/documents', bearer(token));
      await call(
        '/api/v1/tags',
        { ...bearer(token), 'content-type': 'application/json' },
        {
          method: 'POST',
          body: JSON.stringify({ name: 'Robot made', color: 'blue' }),
        },
      );
      clock.set(new Date('2026-06-01T12:00:00.000Z'));
      await call('/api/v1/documents', bearer(token));

      const logged = logger.entries.map(({ message }) => message).join('\n');
      expect(logged).not.toContain(token);
      expect(logged).not.toContain(linkHash(token));
    });
  });

  describe('its scopes', () => {
    it('acts within them as an access token would, in its organization', async () => {
      await addDocuments(harness.databaseUrl, harness.owner, 2, '2026-05-01T09:00:00Z');
      const token = await addPluginToken(harness, { scopes: ['documents:read'] });
      const accessToken = await addAccessToken(harness.databaseUrl, harness.owner.membershipId, {
        scopes: ['documents:read'],
      });

      const asPlugin = await call('/api/v1/documents', bearer(token));
      const asScript = await call('/api/v1/documents', bearer(accessToken.token));

      expect(asPlugin.status).toBe(200);
      expect(titlesOf(asPlugin.body)).toEqual(titlesOf(asScript.body));
      expect(titlesOf(asPlugin.body)).toHaveLength(2);
    });

    it('refuses past them with 403 insufficient_scope naming the missing scope', async () => {
      const token = await addPluginToken(harness, { scopes: ['documents:read'] });

      const refused = await call(
        '/api/v1/tags',
        { ...bearer(token), 'content-type': 'application/json' },
        { method: 'POST', body: JSON.stringify({ name: 'Paid', color: 'blue' }) },
      );

      expect(refused).toMatchObject({
        status: 403,
        wwwAuthenticate:
          'Bearer realm="paperstack", error="insufficient_scope", scope="tags:write"',
        body: { code: 'insufficient_scope' },
      });
      expect(await harness.sql('select name from tags')).toEqual([]);
    });

    it('lets a write scope read, as for access tokens', async () => {
      const token = await addPluginToken(harness, { scopes: ['tags:write'] });

      expect((await call('/api/v1/documents', bearer(token))).status).toBe(200);
    });

    it('reads them fresh from the current approval on every call', async () => {
      const token = await addPluginToken(harness, { scopes: ['documents:read'] });
      const { organizationId } = harness.owner;
      const addTag = () =>
        call(
          '/api/v1/tags',
          { ...bearer(token), 'content-type': 'application/json' },
          { method: 'POST', body: JSON.stringify({ name: 'Paid', color: 'blue' }) },
        );

      expect((await addTag()).status).toBe(403);
      await approveScopes(harness.databaseUrl, organizationId, 'robot', ['tags:write']);
      expect((await addTag()).status).toBe(201);
      await approveScopes(harness.databaseUrl, organizationId, 'robot', []);
      expect((await call('/api/v1/documents', bearer(token))).status).toBe(403);
    });
  });
});

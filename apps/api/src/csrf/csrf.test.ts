import { request } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RouteList } from '../api-pattern/routes.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { addOwner, signIn } from '../testing/users.js';

const changingRequests = [
  ['POST', '/api/v1/session'],
  ['POST', '/api/v1/setup'],
  ['DELETE', '/api/v1/session'],
] as const;

/** Changing routes the walk must find, so a broken walk can't pass by finding nothing. */
const namedChangingRoutes = [
  'POST /api/v1/documents',
  'PATCH /api/v1/documents/:id',
  'PUT /api/v1/documents/:id/fields/:fieldId/options/:optionId',
  'DELETE /api/v1/folders/:id',
  'PUT /api/v1/me/password',
  'POST /api/v1/session',
  'POST /api/v1/setup',
];

/** How many changing routes the api has at least (it had this many when the walk was written). */
const fewestChangingRoutes = 51;

const changingMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

describe('the CSRF check', () => {
  let database: TestDatabase;
  let api: INestApplication;

  // With node:http, not fetch: fetch writes its own `Sec-Fetch-Mode`, so it can't play a page opening.
  async function send(method: string, path: string, headers: Record<string, string> = {}) {
    const url = new URL(path, await api.getUrl());
    return new Promise<{
      status: number;
      contentType: string | undefined;
      body: Record<string, unknown>;
    }>((resolve, reject) => {
      const outgoing = request(url, {
        method,
        headers: { 'content-type': 'application/json', ...headers },
      });
      outgoing.on('error', reject).on('response', (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            contentType: response.headers['content-type'],
            body: JSON.parse(text) as Record<string, unknown>,
          });
        });
      });
      outgoing.end(method === 'GET' ? undefined : '{}');
    });
  }

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    api = await startApi(testApiEnv(database.getConnectionUri()), { createApp: swapProviders() });
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  describe.each(changingRequests)('%s %s', (method, path) => {
    it.each([
      ['a cross-site Sec-Fetch-Site', { 'sec-fetch-site': 'cross-site' }],
      ['a same-site Sec-Fetch-Site', { 'sec-fetch-site': 'same-site' }],
      ['a wrong Origin', { origin: 'https://evil.example' }],
      ['Origin: null', { origin: 'null' }],
      [
        'a cross-site Sec-Fetch-Site even with a matching Origin',
        {
          'sec-fetch-site': 'cross-site',
          origin: 'https://docs.example',
          'x-forwarded-host': 'docs.example',
        },
      ],
    ])('refuses %s with 403 csrf_rejected', async (_, headers) => {
      const response = await send(method, path, headers);

      expect(response.status).toBe(403);
      expect(response.contentType).toMatch(/^application\/problem\+json/);
      expect(response.body).toMatchObject({
        status: 403,
        code: 'csrf_rejected',
        detail: 'This request came from another site and was blocked.',
      });
    });
  });

  it.each([
    ['Sec-Fetch-Site: same-origin', { 'sec-fetch-site': 'same-origin' }],
    ['Sec-Fetch-Site: none', { 'sec-fetch-site': 'none' }],
    [
      'an Origin matching X-Forwarded-Host',
      {
        origin: 'https://Docs.Example',
        'x-forwarded-host': 'docs.example:443',
        'x-forwarded-proto': 'https',
      },
    ],
    ['an Origin matching Host', 'the api address'],
    ['neither header', {}],
  ])('lets a changing request with %s through', async (_, given) => {
    // Fetch always sends the address it calls as `Host`, so that Origin is computed.
    const headers = typeof given === 'string' ? { origin: await api.getUrl() } : given;
    const response = await send('POST', '/api/v1/session', headers);

    // Reached sign-in itself, which then turns down the empty form.
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'validation_failed' });
  });

  describe('walking every changing route of the running api', () => {
    const changingRoutes = () =>
      api
        .get(RouteList)
        .all()
        .map(({ route }) => route)
        .filter((route) => changingMethods.has(route.split(' ')[0] ?? ''));

    it('finds at least the known changing routes', () => {
      const routes = changingRoutes();

      expect(routes).toEqual(expect.arrayContaining(namedChangingRoutes));
      expect(routes.length).toBeGreaterThanOrEqual(fewestChangingRoutes);
    });

    it('refuses a cross-site request on every one with 403 csrf_rejected, without signing in', async () => {
      const answers: Record<string, unknown> = {};
      for (const route of changingRoutes()) {
        const [method = '', path = ''] = route.split(' ');
        // Any value fills a parameter: the check runs before the route looks at it.
        const response = await send(method, path.replace(/:\w+/g, 'x'), {
          'sec-fetch-site': 'cross-site',
        });
        answers[route] = `${String(response.status)} ${String(response.body.code)}`;
      }

      const refused = Object.fromEntries(Object.keys(answers).map((r) => [r, '403 csrf_rejected']));
      expect(answers).toEqual(refused);
    });
  });

  it('never checks a signed-out GET request, even a cross-site one', async () => {
    const response = await send('GET', '/api/v1/setup', {
      'sec-fetch-site': 'cross-site',
      origin: 'https://evil.example',
    });

    expect(response.status).toBe(200);
  });

  describe('a read signed in by cookie', () => {
    let cookie: string;
    let token: string;

    beforeAll(async () => {
      const owner = await addOwner(database.getConnectionUri());
      cookie = await signIn(await api.getUrl(), owner);
      ({ token } = await addAccessToken(database.getConnectionUri(), owner.membershipId));
    });

    it.each([
      ['Sec-Fetch-Site: cross-site', { 'sec-fetch-site': 'cross-site' }],
      ['Origin: null', { origin: 'null' }],
      [
        'a cross-site fetch from a frame',
        { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' },
      ],
      [
        'a cross-site page opening inside a frame',
        {
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'iframe',
        },
      ],
      [
        'a cross-site image',
        { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' },
      ],
    ])('refuses one with %s with 403 csrf_rejected', async (_, headers) => {
      const response = await send('GET', '/api/v1/me', { cookie, ...headers });

      expect(response.status).toBe(403);
      expect(response.contentType).toMatch(/^application\/problem\+json/);
      expect(response.body).toMatchObject({
        status: 403,
        code: 'csrf_rejected',
        detail: 'This request came from another site and was blocked.',
      });
    });

    it.each([
      [
        'a top-level page opening from another site',
        {
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
        },
      ],
      ['Sec-Fetch-Site: same-origin', { 'sec-fetch-site': 'same-origin' }],
      ['Sec-Fetch-Site: same-site', { 'sec-fetch-site': 'same-site' }],
      ['Sec-Fetch-Site: none', { 'sec-fetch-site': 'none' }],
      ['neither header', {}],
    ])('lets one with %s through', async (_, headers) => {
      const response = await send('GET', '/api/v1/me', { cookie, ...headers });

      expect(response.status).toBe(200);
    });

    it('lets a cross-site read with a token through, even beside the cookie', async () => {
      const response = await send('GET', '/api/v1/documents', {
        cookie,
        ...bearer(token),
        'sec-fetch-site': 'cross-site',
        origin: 'null',
      });

      expect(response.status).toBe(200);
    });

    it('still refuses a cross-site changing request opened as a page', async () => {
      const response = await send('POST', '/api/v1/session', {
        cookie,
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'csrf_rejected' });
    });
  });
});

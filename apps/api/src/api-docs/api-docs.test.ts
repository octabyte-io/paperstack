import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';

/** The content policy of the page and each of its files, exactly as decided. */
const contentPolicy =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

describe('GET /api/docs', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let visitor = 0;

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(
      testApiEnv(database.getConnectionUri(), { RATE_LIMIT_SIGNED_OUT_PER_MINUTE: '3' }),
    );
    url = await api.getUrl();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  /** Fetches a path as a new visitor (their own IP, so their own flood count). */
  const open = (path: string, headers: Record<string, string> = {}) =>
    fetch(`${url}${path}`, {
      headers: { 'x-forwarded-for': `198.51.100.${String(++visitor)}`, ...headers },
    });

  /** Every address the page's HTML loads a script, style, icon or image from. */
  async function pageFiles(): Promise<string[]> {
    const html = await (await open('/api/docs')).text();
    return [...html.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map(
      ([, address]) => address ?? '',
    );
  }

  it('answers the HTML page without signing in', async () => {
    const response = await open('/api/docs');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await response.text()).toContain('API docs');
  });

  it('loads every script and style from the install itself', async () => {
    const files = await pageFiles();

    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const file of files) {
      expect(file).toMatch(/^\/api\/docs\/[\w.-]+$/);
      const response = await open(file);
      expect(response.status, file).toBe(200);
      const body = await response.text();
      // No address outside the install in our own files (an SVG's namespace is a name, not a
      // load; Scalar's bundle only names its links, and the content policy blocks the rest).
      const addresses = body.replace(/xmlns="[^"]*"/g, '');
      if (!file.endsWith('/scalar.js')) {
        expect(addresses, file).not.toMatch(/(?:https?:)?\/\/[a-z]/i);
      }
    }
    const types = await Promise.all(
      files.map(async (file) => (await open(file)).headers.get('content-type')),
    );
    expect(types).toEqual(
      expect.arrayContaining(['text/css; charset=utf-8', 'text/javascript; charset=utf-8']),
    );
  });

  it('serves the error code table the refusal card reads', async () => {
    const response = await open('/api/docs/error-codes.json');

    expect(response.status).toBe(200);
    const codes = (await response.json()) as Record<string, { status: number; meaning: string }>;
    expect(codes.invalid_token).toEqual({
      status: 401,
      meaning: "The access token isn't valid: mistyped, made up, expired or revoked.",
    });
  });

  it('sends the content policy, safety and caching headers on the page and each file', async () => {
    for (const path of ['/api/docs', '/api/docs/error-codes.json', ...(await pageFiles())]) {
      const response = await open(path);
      expect(response.headers.get('content-security-policy'), path).toBe(contentPolicy);
      expect(response.headers.get('referrer-policy'), path).toBe('no-referrer');
      expect(response.headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(response.headers.get('cache-control'), path).toBe('no-cache');
      expect(response.headers.get('etag'), path).toMatch(/^(W\/)?".+"$/);
      expect(response.headers.get('x-frame-options'), path).toBeNull();
    }
  });

  it('answers 404 for a file the page does not have', async () => {
    for (const name of ['secret.txt', 'constructor', 'DOCS.CSS']) {
      const response = await open(`/api/docs/${name}`);

      expect(response.status, name).toBe(404);
      expect(((await response.json()) as { code: string }).code, name).toBe('not_found');
    }
  });

  it('ignores a bogus access token or session cookie', async () => {
    const sent: Record<string, string>[] = [
      { authorization: 'Bearer pst_not-a-real-token' },
      { authorization: 'Basic nonsense' },
      { cookie: 'paperstack_session=made-up' },
    ];
    for (const headers of sent) {
      const response = await open('/api/docs', headers);
      expect(response.status).toBe(200);
      expect(response.headers.get('set-cookie')).toBeNull();
    }
  });

  it('counts under the signed-out flood limit', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push(
        (await fetch(`${url}/api/docs`, { headers: { 'x-forwarded-for': '203.0.113.7' } })).status,
      );
    }

    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('adds none of its headers to the api’s other answers', async () => {
    const response = await fetch(`${url}/api/health`);

    expect(response.headers.get('content-security-policy')).toBeNull();
    expect(response.headers.get('referrer-policy')).toBeNull();
  });
});

import { readFileSync } from 'node:fs';
import { get } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';

/** The public document as committed (and shipped), read straight from disk. */
const publicFile = readFileSync(new URL('../../openapi.public.json', import.meta.url), 'utf8');

describe('GET /api/v1/openapi.json', () => {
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

  /** A visitor IP no call has used yet. */
  const newVisitor = () => `198.51.100.${String(++visitor)}`;

  /** Fetches the document as a new visitor (their own IP, so their own flood count). */
  const fetchDocument = (headers: Record<string, string> = {}, ip = newVisitor()) =>
    fetch(`${url}/api/v1/openapi.json`, { headers: { 'x-forwarded-for': ip, ...headers } });

  /**
   * Asks for the document with `If-None-Match: etag`, as a client generator's cache would. Through
   * plain HTTP: `fetch` adds `Cache-Control: no-cache` to a conditional request, which asks for
   * the whole document again.
   */
  const askAgain = (etag: string) =>
    new Promise<{ status?: number; body: string }>((resolve, reject) => {
      get(
        `${url}/api/v1/openapi.json`,
        { headers: { 'if-none-match': etag, 'x-forwarded-for': newVisitor() } },
        (response) => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => (body += chunk));
          response.on('end', () => {
            resolve({ status: response.statusCode, body });
          });
        },
      ).on('error', reject);
    });

  it('answers the public file on disk byte for byte, without signing in', async () => {
    const response = await fetchDocument();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await response.text()).toBe(publicFile);
  });

  it('lists no internal route', async () => {
    const document = (await (await fetchDocument()).json()) as { paths: Record<string, unknown> };

    expect(Object.keys(document.paths)).toContain('/api/v1/documents');
    for (const internal of ['/api/health', '/api/v1/session', '/api/v1/openapi.json']) {
      expect(document.paths).not.toHaveProperty([internal]);
    }
  });

  it('is never sniffed, sends no referrer, is checked again before reuse and has no CORS header', async () => {
    const response = await fetchDocument({ origin: 'https://elsewhere.example' });

    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.headers.get('etag')).toMatch(/^(W\/)?".+"$/);
    expect(
      [...response.headers.keys()].filter((name) => name.startsWith('access-control-')),
    ).toEqual([]);
  });

  it('answers 304 with no body when the ETag still matches', async () => {
    const etag = (await fetchDocument()).headers.get('etag') ?? '';

    const again = await askAgain(etag);

    expect(again).toEqual({ status: 304, body: '' });
  });

  it('ignores a bogus access token or session cookie', async () => {
    const withToken = await fetchDocument({ authorization: 'Bearer pst_not-a-real-token' });
    const withBrokenHeader = await fetchDocument({ authorization: 'Basic nonsense' });
    const withCookie = await fetchDocument({ cookie: 'paperstack_session=made-up' });

    for (const response of [withToken, withBrokenHeader, withCookie]) {
      expect(response.status).toBe(200);
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(await response.text()).toBe(publicFile);
    }
  });

  it('counts under the signed-out flood limit', async () => {
    const ip = '203.0.113.9';
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await fetchDocument({}, ip)).status);

    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('adds none of its headers to the api’s other answers', async () => {
    const response = await fetch(`${url}/api/health`);

    expect(response.headers.get('referrer-policy')).toBeNull();
    expect(response.headers.get('x-content-type-options')).toBeNull();
    expect(response.headers.get('cache-control')).toBeNull();
  });
});

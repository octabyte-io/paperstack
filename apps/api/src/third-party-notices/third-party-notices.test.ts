import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';

/**
 * Where the image build writes the notices: the app's root, beside `dist/`. A checkout has none
 * (the file is never committed), so the test writes one there for as long as it runs.
 */
const noticesFile = new URL('../../THIRD-PARTY-NOTICES.txt', import.meta.url);
const notices = 'THIRD-PARTY SOFTWARE NOTICES\n\nleft-pad 1.3.0\nLicense: WTFPL\n';

describe('GET /api/third-party-notices.txt', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let visitor = 0;

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()));
    url = await api.getUrl();
  });

  afterAll(async () => {
    rmSync(noticesFile, { force: true });
    await api.close();
    await database.stop();
  });

  /** Fetches the notices as a new visitor (their own IP, so their own flood count). */
  const open = () =>
    fetch(`${url}/api/third-party-notices.txt`, {
      headers: { 'x-forwarded-for': `198.51.100.${String(++visitor)}` },
    });

  it('answers 404 not_found where no build wrote the file, as in a checkout', async () => {
    rmSync(noticesFile, { force: true });

    const response = await open();

    expect(response.status).toBe(404);
    expect(((await response.json()) as { code: string }).code).toBe('not_found');
  });

  it('answers the file the image build wrote as plain text, without signing in', async () => {
    writeFileSync(noticesFile, notices);

    const response = await open();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.text()).toBe(notices);
  });

  it('is not in the public API document', () => {
    const publicDocument = JSON.parse(
      readFileSync(new URL('../../openapi.public.json', import.meta.url), 'utf8'),
    ) as { paths: Record<string, unknown> };

    expect(Object.keys(publicDocument.paths)).not.toContain('/api/third-party-notices.txt');
    expect(Object.keys(publicDocument.paths).every((path) => path.startsWith('/api/v1/'))).toBe(
      true,
    );
  });
});

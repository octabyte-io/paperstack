import { HttpStatus, type INestApplication, InternalServerErrorException } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProblemException } from '../api-pattern/problem.js';
import type { AppLogger } from '../logging/app-logger.js';
import { SetupService } from '../setup/setup.service.js';
import { startApi } from '../start-api.js';
import { capturedLines } from '../testing/captured-lines.js';
import { type FakeSentry, startFakeSentry } from '../testing/fake-sentry/fake-sentry.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';

// Error reports from the booted api (ADR 0127): with `SENTRY_DSN` pointing at the fake receiver,
// the 500s the global filter answers and the crashes nobody caught are reported with the request
// id; 4xx answers and expected 5xx failures are not, and with no DSN nothing is sent at all.

/** What the setup check does on the next calls: the stand-in each test sets. */
let isDone: () => Promise<boolean> = () => Promise.resolve(false);
const setupStandIn = { isDone: () => isDone() };

const markers = {
  cookie: 'paperstack_session=cookie-marker-9052',
  query: 'query-marker-3817',
  header: 'header-marker-4410',
};

/** Boots an api whose setup check is the stand-in, with `env` added. */
const startFailingApi = (database: TestDatabase, logger: AppLogger, env: NodeJS.ProcessEnv = {}) =>
  startApi(testApiEnv(database.getConnectionUri(), env), {
    logger,
    createApp: swapProviders({ provide: SetupService, useValue: setupStandIn }),
  });

/** `GET /api/v1/setup` with a cookie, a header and a query string carrying markers. */
const callSetup = async (api: INestApplication) =>
  fetch(`${await api.getUrl()}/api/v1/setup?q=${markers.query}`, {
    headers: { cookie: markers.cookie, 'x-marker': markers.header },
  });

describe('error reports with SENTRY_DSN set', () => {
  const { lines, logger } = capturedLines();
  let database: TestDatabase;
  let fake: FakeSentry;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startTestDatabase();
    fake = await startFakeSentry();
    api = await startFailingApi(database, logger, { SENTRY_DSN: fake.dsn });
  });

  afterAll(async () => {
    await api.close();
    await fake[Symbol.asyncDispose]();
    await database.stop();
  });

  beforeEach(() => {
    (fake.received as unknown[]).length = 0;
  });

  /** Waits for `count` reports in all. */
  const reports = async (count: number) => {
    await vi.waitFor(
      () => {
        expect(fake.received.length).toBeGreaterThanOrEqual(count);
      },
      { timeout: 10_000, interval: 50 },
    );
    return fake.received;
  };

  it('says at start-up where reports are sent', () => {
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: 'info',
        context: 'ErrorReports',
        message: `Error reports on: sending to ${fake.host}`,
      }),
    );
  });

  it('reports a crash nobody caught with the request id, route, method and status, to the envelope address', async () => {
    isDone = () => Promise.reject(new TypeError('Cannot read properties of undefined'));

    const response = await callSetup(api);

    expect(response.status).toBe(500);
    const [report] = await reports(1);
    expect(report?.method).toBe('POST');
    expect(report?.path).toBe('/api/1/envelope/');
    expect(report?.headers['x-sentry-auth']).toMatch(/sentry_key=fake-public-key/);
    expect(report?.event).toMatchObject({
      level: 'error',
      platform: 'node',
      tags: {
        app: 'api',
        request_id: response.headers.get('x-request-id'),
        method: 'GET',
        route: '/api/v1/setup',
        status: '500',
      },
      exception: {
        values: [{ type: 'TypeError', value: 'Cannot read properties of undefined' }],
      },
    });
  });

  it('reports a 500 thrown as such, and no cookie, header or query string goes with it', async () => {
    isDone = () => Promise.reject(new InternalServerErrorException());

    const response = await callSetup(api);

    expect(response.status).toBe(500);
    const [report] = await reports(1);
    expect(report?.event).toMatchObject({
      tags: { request_id: response.headers.get('x-request-id'), status: '500' },
      exception: { values: [{ type: 'InternalServerErrorException' }] },
    });
    const sent = JSON.stringify(report).toLowerCase();
    for (const marker of Object.values(markers)) expect(sent).not.toContain(marker.toLowerCase());
  });

  it('reports neither a 4xx nor an expected, explained 5xx answer', async () => {
    isDone = () =>
      Promise.reject(
        new ProblemException(HttpStatus.INSUFFICIENT_STORAGE, 'storage_full', 'Full.'),
      );
    expect((await callSetup(api)).status).toBe(507);
    expect((await fetch(`${await api.getUrl()}/api/v1/no-such-thing`)).status).toBe(404);
    isDone = () => Promise.reject(new Error('The database fell over'));

    const last = await callSetup(api);

    // Only the last call's report arrives: the ones before sent none.
    const [report] = await reports(1);
    expect(fake.received).toHaveLength(1);
    expect(report?.event).toMatchObject({
      tags: { request_id: last.headers.get('x-request-id') },
    });
  });
});

describe('error reports without SENTRY_DSN', () => {
  const { lines, logger } = capturedLines();
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startFailingApi(database, logger);
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('says at start-up that reports are off', () => {
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: 'info',
        context: 'ErrorReports',
        message: 'Error reports off: SENTRY_DSN is not set',
      }),
    );
  });

  it('makes no network call for a 500 or a crash', async () => {
    const apiUrl = await api.getUrl();
    const fetches = vi.spyOn(globalThis, 'fetch');
    try {
      isDone = () => Promise.reject(new TypeError('Cannot read properties of undefined'));
      expect((await callSetup(api)).status).toBe(500);
      isDone = () => Promise.reject(new InternalServerErrorException());
      expect((await callSetup(api)).status).toBe(500);
      // Give a report that should not exist time to be sent.
      await new Promise((resolve) => setTimeout(resolve, 500));

      const addressOf = (url: Parameters<typeof fetch>[0]) =>
        url instanceof Request ? url.url : url.toString();
      const elsewhere = fetches.mock.calls.filter(([url]) => !addressOf(url).startsWith(apiUrl));
      expect(elsewhere).toEqual([]);
    } finally {
      fetches.mockRestore();
    }
  });
});

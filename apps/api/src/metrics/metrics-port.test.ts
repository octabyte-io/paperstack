import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import type { RunningWorker } from '../start-worker.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { capturedLines } from '../testing/captured-lines.js';
import { newestMetricsUrl, seriesProblems, valueOf } from '../testing/metric-series.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testStorageFolder } from '../testing/storage-folders.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { startTestWorker } from '../testing/test-worker.js';
import { addOwner, signIn } from '../testing/users.js';
import { testQueuePrefix } from '../testing/valkey.js';

// Metrics are served on a port of their own in the api and the worker, off unless METRICS_PORT is
// set, and with METRICS_TOKEN only to a scraper sending that token (ADR 0144). Port 0 here stands
// for any free port: the start-up line names the one taken.

const metricsToken = 'scrape-token-for-tests';
const documentId = 'c0ffee00-1234-4abc-8def-0123456789ab';

/** A scrape of `url`, sending `headers`. */
async function scrape(url: string, headers: Record<string, string> = {}) {
  const response = await fetch(url, { headers });
  return { status: response.status, text: await response.text() };
}

describe('the metrics port', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await startTestDatabase();
  });

  afterAll(async () => {
    await database.stop();
  });

  describe('with METRICS_PORT and METRICS_TOKEN set', () => {
    const { lines, logger, linesWith } = capturedLines();
    let api: INestApplication;
    let worker: RunningWorker;
    let apiMetrics: string;
    let workerMetrics: string;
    let accessToken: string;
    let cookie: string;

    beforeAll(async () => {
      const metricsEnv = { METRICS_PORT: '0', METRICS_TOKEN: metricsToken };
      api = await startApi(testApiEnv(database.getConnectionUri(), metricsEnv), { logger });
      apiMetrics = newestMetricsUrl(lines);
      worker = await startTestWorker({
        databaseUrl: database.getConnectionUri(),
        storageFolder: testStorageFolder(),
        queuePrefix: testQueuePrefix(),
        takesNoJobs: true,
        logger,
        env: metricsEnv,
      });
      workerMetrics = newestMetricsUrl(lines);
      const owner = await addOwner(database.getConnectionUri());
      accessToken = (await addAccessToken(database.getConnectionUri(), owner.membershipId)).token;
      cookie = await signIn(await api.getUrl(), owner);
    });

    afterAll(async () => {
      await worker.close();
      await api.close();
    });

    it('says at start-up, at info, in the api and the worker, that metrics are on and a token is required', () => {
      const said = lines.filter((line) => line.context === 'Metrics');
      expect(said).toEqual([
        expect.objectContaining({
          level: 'info',
          message: `Metrics on: port ${new URL(apiMetrics).port}, a token is required`,
        }),
        expect.objectContaining({
          level: 'info',
          message: `Metrics on: port ${new URL(workerMetrics).port}, a token is required`,
        }),
      ]);
    });

    it.each([
      ['no token', {}],
      ['a wrong token', bearer('not-the-metrics-token')],
      ['the token without Bearer', { authorization: metricsToken }],
    ])('answers 401 to a scrape with %s, in the api and the worker', async (_, headers) => {
      for (const url of [apiMetrics, workerMetrics]) {
        const refused = await scrape(url, headers);
        expect(refused.status).toBe(401);
        expect(refused.text).not.toContain('paperstack_');
      }
    });

    it('never opens metrics to an access token or a session', async () => {
      for (const url of [apiMetrics, workerMetrics]) {
        expect((await scrape(url, bearer(accessToken))).status).toBe(401);
        expect((await scrape(url, { cookie })).status).toBe(401);
      }
    });

    it('serves each app its own metrics with the token, logging the scrape at debug only', async () => {
      const fromApi = await scrape(apiMetrics, bearer(metricsToken));
      const fromWorker = await scrape(workerMetrics, bearer(metricsToken));

      expect(fromApi.status).toBe(200);
      expect(valueOf(fromApi.text, 'paperstack_build_info', { app: 'api' })).toBe(1);
      expect(valueOf(fromApi.text, 'process_cpu_user_seconds_total')).toBeGreaterThan(0);
      expect(fromWorker.status).toBe(200);
      expect(valueOf(fromWorker.text, 'paperstack_build_info', { app: 'worker' })).toBe(1);
      expect(fromWorker.text).not.toContain('paperstack_http_requests_total');
      const scrapes = await linesWith({ path: '/metrics', status: 200 });
      expect(scrapes.map((line) => line.level)).toEqual(scrapes.map(() => 'debug'));
    });

    it('serves only /metrics there, and nothing of it under /api on the api port', async () => {
      expect(
        (await scrape(apiMetrics.replace('/metrics', '/api/metrics'), bearer(metricsToken))).status,
      ).toBe(404);
      const apiUrl = await api.getUrl();
      expect((await scrape(`${apiUrl}/metrics`, bearer(metricsToken))).status).toBe(404);
      expect((await scrape(`${apiUrl}/api/metrics`, bearer(metricsToken))).status).toBe(404);
    });

    it('counts api requests by route pattern, never by real path, and leaves health checks out', async () => {
      const apiUrl = await api.getUrl();
      await fetch(`${apiUrl}/api/v1/documents/${documentId}`, { headers: bearer(accessToken) });
      await fetch(`${apiUrl}/api/v1/no-such-thing/${documentId}`);
      await fetch(`${apiUrl}/api/health`);
      await fetch(`${apiUrl}/api/ready`);
      await linesWith({ path: `/api/v1/no-such-thing/${documentId}` });

      const { text } = await scrape(apiMetrics, bearer(metricsToken));
      expect(
        valueOf(text, 'paperstack_http_requests_total', {
          method: 'GET',
          route: '/api/v1/documents/:id',
          status: '404',
        }),
      ).toBe(1);
      expect(
        valueOf(text, 'paperstack_http_request_duration_seconds_count', {
          method: 'GET',
          route: '/api/v1/documents/:id',
        }),
      ).toBe(1);
      expect(
        valueOf(text, 'paperstack_http_requests_total', { route: 'unmatched', status: '404' }),
      ).toBeGreaterThanOrEqual(1);
      expect(text).not.toContain('/api/health');
      expect(text).not.toContain('/api/ready');
      expect(text).not.toContain(documentId);
      expect(seriesProblems(text)).toEqual([]);
      expect(lines.map((line) => JSON.stringify(line)).join('\n')).not.toContain(metricsToken);
    });
  });

  describe('without METRICS_PORT', () => {
    const { lines, logger } = capturedLines();
    let api: INestApplication;
    let worker: RunningWorker;

    beforeAll(async () => {
      const env = { METRICS_PORT: '', METRICS_TOKEN: metricsToken };
      api = await startApi(testApiEnv(database.getConnectionUri(), env), { logger });
      worker = await startTestWorker({
        databaseUrl: database.getConnectionUri(),
        storageFolder: testStorageFolder(),
        queuePrefix: testQueuePrefix(),
        takesNoJobs: true,
        logger,
        env,
      });
    });

    afterAll(async () => {
      await worker.close();
      await api.close();
    });

    it('opens no metrics port in the api or the worker, and says nothing of metrics', async () => {
      expect(lines.filter((line) => line.context === 'Metrics')).toEqual([]);
      await expect(fetch('http://127.0.0.1:9464/metrics')).rejects.toThrow();
      expect((await fetch(`${await api.getUrl()}/metrics`)).status).toBe(404);
    });
  });
});

import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import packageJson from '../../package.json' with { type: 'json' };
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';

describe('GET /api/health', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()));
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('answers 200 with status ok and the api version', async () => {
    const response = await fetch(`${await api.getUrl()}/api/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', version: packageJson.version });
  });
});

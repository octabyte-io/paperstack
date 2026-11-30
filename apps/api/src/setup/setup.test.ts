import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';

describe('GET /api/v1/setup', () => {
  let database: TestDatabase;
  let api: INestApplication;

  const setupState = async () => {
    const response = await fetch(`${await api.getUrl()}/api/v1/setup`);
    return { status: response.status, body: await response.json() };
  };

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), { createApp: swapProviders() });
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('answers done: false on a fresh install with no organization', async () => {
    expect(await setupState()).toEqual({ status: 200, body: { done: false } });
  });

  it('answers done: true once an organization exists', async () => {
    await queryTestDatabase(
      database.getConnectionUri(),
      `insert into organizations (name) values ('Acme')`,
    );

    expect(await setupState()).toEqual({ status: 200, body: { done: true } });
  });
});

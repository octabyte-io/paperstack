import { mkdir, rm } from 'node:fs/promises';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testStorageFolder } from '../testing/storage-folders.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { startValkeyGate, type ValkeyGate } from '../testing/valkey-gate.js';

interface Readiness {
  checks: Record<string, string>;
}

describe('GET /api/ready', () => {
  let database: TestDatabase;
  let api: INestApplication;
  const storageFolder = testStorageFolder();
  const logger = new RecordingLogger();

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(
      testApiEnv(database.getConnectionUri(), { STORAGE_LOCAL_PATH: storageFolder }),
      { logger },
    );
  });

  afterAll(async () => {
    await api.close();
  });

  it('answers 200 with every check ok while the database, the storage folder and the queue server are there', async () => {
    const response = await fetch(`${await api.getUrl()}/api/ready`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      checks: { database: 'ok', storage: 'ok', queue: 'ok' },
    });
  });

  it('answers 503 with the storage down once the storage folder is gone, logging why but not answering it', async () => {
    await rm(storageFolder, { recursive: true });

    const response = await fetch(`${await api.getUrl()}/api/ready`);

    expect(response.status).toBe(503);
    expect(await response.text()).toBe(
      '{"status":"down","checks":{"database":"ok","storage":"down","queue":"ok"}}',
    );
    const logged = logger.at('error').find((message) => message.startsWith('Storage check failed'));
    expect(logged).toContain(storageFolder);
    await mkdir(storageFolder, { mode: 0o700 });
  });

  it('answers 503 with the database down and no error details once the database stops', async () => {
    await database.stop();

    const startedAt = Date.now();
    const response = await fetch(`${await api.getUrl()}/api/ready`);

    expect(Date.now() - startedAt).toBeLessThan(3000);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe(
      '{"status":"down","checks":{"database":"down","storage":"ok","queue":"ok"}}',
    );
  });
});

describe('GET /api/ready while the queue server is down', () => {
  let database: TestDatabase;
  let gate: ValkeyGate;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startTestDatabase();
    gate = await startValkeyGate();
    gate.open();
    api = await startApi(testApiEnv(database.getConnectionUri(), { REDIS_URL: gate.url }), {
      logger: new RecordingLogger(),
    });
  });

  afterAll(async () => {
    await api.close();
    await gate.stop();
    await database.stop();
  });

  it('reads the queue down at once but stays ready, then reads it up again once it is back', async () => {
    gate.shut();

    const startedAt = Date.now();
    const down = await fetch(`${await api.getUrl()}/api/ready`);

    expect(Date.now() - startedAt).toBeLessThan(3000);
    expect(down.status).toBe(200);
    expect(await down.json()).toEqual({
      status: 'ok',
      checks: { database: 'ok', storage: 'ok', queue: 'down' },
    });

    gate.open();
    await expect
      .poll(
        async () =>
          ((await (await fetch(`${await api.getUrl()}/api/ready`)).json()) as Readiness).checks
            .queue,
        { timeout: 10_000 },
      )
      .toBe('ok');
  });
});

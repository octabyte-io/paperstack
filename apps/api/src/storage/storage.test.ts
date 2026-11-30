import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testStorageFolder } from '../testing/storage-folders.js';
import { testApiEnv } from '../testing/test-api-env.js';

describe('preparing the storage folder at boot', () => {
  let database: TestDatabase;
  const apis: INestApplication[] = [];

  const boot = async (storageFolder: string) => {
    const api = await startApi(
      testApiEnv(database.getConnectionUri(), { STORAGE_LOCAL_PATH: storageFolder }),
    );
    apis.push(api);
    return api;
  };

  beforeAll(async () => {
    database = await startTestDatabase();
  });

  afterAll(async () => {
    await Promise.all(apis.map((api) => api.close()));
    await database.stop();
  });

  it('stops with a message naming the folder and the uid when the folder is a file', async () => {
    const notAFolder = testStorageFolder();
    await mkdir(dirname(notAFolder), { recursive: true });
    await writeFile(notAFolder, '');

    const booting = boot(notAFolder);

    await expect(booting).rejects.toThrow(
      `Can't use the storage folder ${notAFolder} (the api runs as uid ${String(process.getuid?.())})`,
    );
  });

  it('removes temp files left over an hour ago and keeps newer ones', async () => {
    const storageFolder = testStorageFolder();
    const tempFolder = join(storageFolder, '.tmp');
    await mkdir(tempFolder, { recursive: true });
    await writeFile(join(tempFolder, 'left-by-a-crash'), 'old');
    await writeFile(join(tempFolder, 'upload-in-flight'), 'recent');
    const overAnHourAgo = new Date(Date.now() - 61 * 60 * 1000);
    await utimes(join(tempFolder, 'left-by-a-crash'), overAnHourAgo, overAnHourAgo);

    await boot(storageFolder);

    expect(await readdir(tempFolder)).toEqual(['upload-in-flight']);
  });
});

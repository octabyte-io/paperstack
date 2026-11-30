import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { inject } from 'vitest';
import { TestPluginsFolder } from './plugins-folder.js';
import { testStorageFolder } from './storage-folders.js';
import { testRedisUrl } from './valkey.js';

/** The secrets key every test api and worker runs with (a harmless fixed one). */
export const testSecretsKey = '5e7c1a9f3b2d4e6f8a0c1e3b5d7f9a2c4e6b8d0f1a3c5e7b9d2f4a6c8e0b1d3f';

/**
 * A fresh path for one test api's local-only door (not made yet: the api makes its folder), in the
 * run's temp folder, short enough for a socket file.
 */
export const testDoorSocket = (): string =>
  join(inject('storageFolders'), `door-${randomUUID()}`, 'api.sock');

/**
 * The settings a test api needs to boot: the given database, a fresh storage folder, the run's
 * test Valkey, the test secrets key, a fresh empty plugins folder, a fresh local-only door and any
 * free port. `overrides` replaces or adds settings (`UPLOAD_MAX_SIZE_MB`, a bad `PORT`, ...).
 */
export function testApiEnv(
  databaseUrl: string,
  overrides: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
  return {
    PORT: '0',
    DATABASE_URL: databaseUrl,
    STORAGE_LOCAL_PATH: testStorageFolder(),
    REDIS_URL: testRedisUrl(),
    SECRETS_KEY: testSecretsKey,
    PLUGINS_PATH: TestPluginsFolder.make().path,
    LOCAL_DOOR_SOCKET: testDoorSocket(),
    ...overrides,
  };
}

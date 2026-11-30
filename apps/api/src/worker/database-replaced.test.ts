import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSideDatabase, swapInSideDatabase } from '../backups/side-database.js';
import type { RunningWorker } from '../start-worker.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testStorageFolder } from '../testing/storage-folders.js';
import { startTestWorker } from '../testing/test-worker.js';
import { testQueuePrefix } from '../testing/valkey.js';

// A restore swaps the restored database in by name (ADR 0147); the worker's connections come back
// on their own, so it ends itself for Compose to start it again on the restored install.

describe('the worker once a restore replaced its database', () => {
  let database: TestDatabase;
  let worker: RunningWorker;
  let ends: number;

  beforeEach(async () => {
    database = await startTestDatabase();
    ends = 0;
    worker = await startTestWorker({
      databaseUrl: database.getConnectionUri(),
      storageFolder: testStorageFolder(),
      queuePrefix: testQueuePrefix(),
      whenDatabaseReplaced: {
        checkMs: 50,
        end: () => {
          ends += 1;
        },
      },
    });
  });

  afterEach(async () => {
    await worker.close();
    await database.stop();
  });

  it('goes on while its database stays', async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(ends).toBe(0);
  });

  it('ends itself once a restore swapped another database in under its name', async () => {
    await makeSideDatabase(database.getConnectionUri());
    await swapInSideDatabase(database.getConnectionUri(), () => Promise.resolve());

    await vi.waitFor(() => {
      expect(ends).toBe(1);
    });
  });
});

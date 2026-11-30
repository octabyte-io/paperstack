import { realPdf } from '@paperstack/config/test-files';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordingLogger } from '../testing/recording-logger.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

describe('files waiting to be deleted while a backup holds its lock', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({ logger, fileDeletesEveryMs: 200 });
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Holds the backup database lock on a connection of its own, as `paperstack backup` does. */
  async function holdBackupLock(): Promise<() => Promise<void>> {
    const client = new pg.Client({ connectionString: harness.databaseUrl });
    await client.connect();
    await client.query("select pg_advisory_lock(hashtextextended('paperstack:backup', 0))");
    return () => client.end();
  }

  const call = (method: string, path: string) =>
    fetch(`${harness.url}/api/v1${path}`, { method, headers: { cookie: harness.cookie } });

  it('keeps the files of an emptied trash until the lock is let go, then deletes them', async () => {
    const upload = await harness.upload([filePart('Lease.pdf', realPdf(100))]);
    await call('DELETE', `/documents/${String(upload.body.id)}`);
    const keys = await harness.storedKeys();
    expect(keys).toHaveLength(1);
    const release = await holdBackupLock();

    expect((await call('DELETE', '/trash')).status).toBe(204);
    await expect
      .poll(() => logger.at('log'))
      .toContainEqual(expect.stringContaining('until the backup ends'));
    expect(await harness.sql('select id from documents')).toEqual([]);
    expect(await harness.storedKeys()).toEqual(keys);

    await release();
    await expect.poll(() => harness.storedKeys()).toEqual([]);
    expect(await harness.sql('select key from files_to_delete')).toEqual([]);
  });
});

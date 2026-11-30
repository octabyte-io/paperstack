import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FaultyStorage } from '../testing/faulty-storage.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

describe('deleting for good when the stored file cannot be deleted', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let storage: FaultyStorage;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({
      logger,
      fileDeletesEveryMs: 200,
      makeStorage: (folder) => (storage = new FaultyStorage(folder)),
    });
  });

  beforeEach(async () => {
    storage.heal();
    await harness.reset();
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Calls the api as the signed-in owner, answering its status. */
  async function call(method: string, path: string): Promise<number> {
    const response = await fetch(`${harness.url}/api/v1${path}`, {
      method,
      headers: { cookie: harness.cookie },
    });
    return response.status;
  }

  /** The files waiting to be deleted, by key. */
  const waitingKeys = async () =>
    (await harness.sql('select key from files_to_delete order by key')).map((row) => row.key);

  /** Uploads a file and moves it to the trash, answering its id and stored key. */
  async function uploadToTrash(): Promise<{ id: string; key: string }> {
    const upload = await harness.upload([filePart('Lease.pdf', realPdf(100))]);
    const id = String(upload.body.id);
    await call('DELETE', `/documents/${id}`);
    const [key = ''] = await harness.storedKeys();
    return { id, key };
  }

  it.each([
    ['deleting it for good', (id: string) => call('DELETE', `/trash/${id}`)],
    ['emptying the trash', () => call('DELETE', '/trash')],
  ])(
    'still answers 204 when %s, with the rows gone and the file left waiting, then retried',
    async (_, erase) => {
      const { id, key } = await uploadToTrash();
      storage.deleteFails = true;

      expect(await erase(id)).toBe(204);
      expect(await harness.sql('select id from documents')).toEqual([]);
      expect(await harness.sql('select id from document_versions')).toEqual([]);
      await expect
        .poll(() => logger.at('error'))
        .toContainEqual(expect.stringContaining(`key ${key}`));
      expect(await harness.storedKeys()).toEqual([key]);
      expect(await waitingKeys()).toEqual([key]);

      storage.heal();
      await expect.poll(() => harness.storedKeys()).toEqual([]);
      expect(await waitingKeys()).toEqual([]);
    },
  );

  it.each([
    ['deleting it for good', (id: string) => call('DELETE', `/trash/${id}`)],
    ['emptying the trash', () => call('DELETE', '/trash')],
  ])(
    'when %s, a thumbnail that cannot be deleted is left waiting and logged, and the file still goes',
    async (_, erase) => {
      const { id, key } = await uploadToTrash();
      const thumbnailKey = `${key}-thumbnail`;
      await harness.sql('update document_versions set thumbnail_key = $1 where document_id = $2', [
        thumbnailKey,
        id,
      ]);
      await writeFile(join(harness.storageFolder, thumbnailKey), 'webp');
      storage.undeletable.add(thumbnailKey);

      expect(await erase(id)).toBe(204);
      expect(await harness.sql('select id from documents')).toEqual([]);
      await expect.poll(() => harness.storedKeys()).toEqual([thumbnailKey]);
      expect(await waitingKeys()).toEqual([thumbnailKey]);
      await expect
        .poll(() => logger.at('error'))
        .toContainEqual(expect.stringContaining(`key ${thumbnailKey}`));
      expect(logger.at('error').every((line) => line.includes(`key ${thumbnailKey}`))).toBe(true);
    },
  );
});

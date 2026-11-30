import { realPdf } from '@paperstack/config/test-files';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { errno, FaultyStorage } from '../testing/faulty-storage.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

describe('POST /api/v1/documents when storage or the database fails', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let storage: FaultyStorage;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({
      logger,
      makeStorage: (folder) => (storage = new FaultyStorage(folder)),
    });
  });

  beforeEach(async () => {
    storage.heal();
    logger.entries.length = 0;
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('answers 507 storage_full when the disk is full, keeping nothing', async () => {
    storage.uploadFailure = errno('ENOSPC');

    const response = await harness.upload([filePart('a.pdf', realPdf(100))]);

    expect(response.status).toBe(507);
    expect(response.body).toEqual({
      type: 'about:blank',
      title: 'Insufficient Storage',
      status: 507,
      code: 'storage_full',
      detail: 'The server is out of storage space. Nothing was saved.',
    });
    expect(await harness.sql('select id from documents')).toEqual([]);
  });

  it('answers any other storage failure with 500 internal_error', async () => {
    storage.uploadFailure = errno('EIO');

    const response = await harness.upload([filePart('a.pdf', realPdf(100))]);

    expect(response.status).toBe(500);
    expect(response.body.code).toBe('internal_error');
    expect(await harness.sql('select id from documents')).toEqual([]);
  });

  describe('when the rows cannot be inserted after the file is stored', () => {
    beforeEach(async () => {
      await harness.sql(`
        create function refuse_versions() returns trigger language plpgsql
        as $$ begin raise exception 'refused by the test'; end $$;
        create trigger refuse_versions before insert on document_versions
        for each row execute function refuse_versions();`);
    });

    afterEach(async () => {
      await harness.sql('drop function refuse_versions cascade');
    });

    it('deletes the stored file and answers 500, with no rows', async () => {
      const response = await harness.upload([filePart('a.pdf', realPdf(100))]);

      expect(response.status).toBe(500);
      expect(response.body.code).toBe('internal_error');
      expect(await harness.sql('select id from documents')).toEqual([]);
      expect(await harness.storedKeys()).toEqual([]);
    });

    it('logs the key of a stored file it could not delete, at error level', async () => {
      storage.deleteFails = true;

      const response = await harness.upload([filePart('a.pdf', realPdf(100))]);

      expect(response.status).toBe(500);
      const [key] = await harness.storedKeys();
      expect(key).toMatch(
        new RegExp(`^${harness.owner.organizationId}/[0-9a-f-]{36}/[0-9a-f-]{36}$`),
      );
      expect(logger.at('error')).toContainEqual(expect.stringContaining(`key ${String(key)}`));
      expect(await harness.sql('select id from documents')).toEqual([]);
    });
  });
});

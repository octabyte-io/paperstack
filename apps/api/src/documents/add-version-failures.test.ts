import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { putInTrash } from '../testing/documents.js';
import { errno, FaultyStorage } from '../testing/faulty-storage.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

describe('POST /api/v1/documents/{id}/versions when the file is refused or storage fails', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let storage: FaultyStorage;
  const logger = new RecordingLogger();
  /** A document with its first version, as uploaded. */
  let document: Record<string, unknown>;
  let id: string;

  beforeAll(async () => {
    harness = await startUploadHarness({
      logger,
      makeStorage: (folder) => (storage = new FaultyStorage(folder)),
      env: { UPLOAD_MAX_SIZE_MB: '1' },
    });
  });

  beforeEach(async () => {
    storage.heal();
    await harness.reset();
    const upload = await harness.upload([filePart('Plan.pdf', realPdf(1000))]);
    // The upload answer also names duplicates; reading the document back does not.
    document = { ...upload.body };
    delete document.duplicateOf;
    id = String(document.id);
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await harness.stop();
  });

  const addVersion = () => harness.addVersion(id, [filePart('plan.pdf', realPdf(500))]);

  /** The document is as uploaded, with one version and its one stored file. */
  async function unchanged(): Promise<void> {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      headers: { cookie: harness.cookie },
    });
    expect(await response.json()).toEqual(document);
    expect(await harness.sql('select id from document_versions')).toHaveLength(1);
    expect(await harness.storedKeys()).toHaveLength(1);
  }

  it('refuses a file over the size limit with 413, keeping nothing', async () => {
    const response = await harness.addVersion(id, [filePart('big.pdf', realPdf(1024 * 1024 + 1))]);

    expect(response.status).toBe(413);
    expect(response.body.code).toBe('file_too_large');
    await unchanged();
  });

  it('answers 507 storage_full when the disk is full, leaving the document as it was', async () => {
    storage.uploadFailure = errno('ENOSPC');

    const response = await addVersion();

    expect(response.status).toBe(507);
    expect(response.body.code).toBe('storage_full');
    await unchanged();
  });

  it('answers any other storage failure with 500 internal_error, keeping nothing', async () => {
    storage.uploadFailure = errno('EIO');

    const response = await addVersion();

    expect(response.status).toBe(500);
    expect(response.body.code).toBe('internal_error');
    await unchanged();
  });

  describe('when the document goes to the trash while its file is stored', () => {
    beforeEach(() => {
      storage.afterUpload = () =>
        putInTrash(harness.databaseUrl, [id], harness.owner, '2026-01-01');
    });

    it('answers 404 document_not_found and deletes the stored file', async () => {
      const response = await addVersion();

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('document_not_found');
      expect(await harness.sql('select id from document_versions')).toHaveLength(1);
      expect(await harness.storedKeys()).toHaveLength(1);
    });

    it('logs one error line with the key of a stored file it could not delete', async () => {
      const before = await harness.storedKeys();
      storage.deleteFails = true;

      await addVersion();

      const [left] = (await harness.storedKeys()).filter((key) => !before.includes(key));
      expect(left).toMatch(new RegExp(`^${harness.owner.organizationId}/${id}/[0-9a-f-]{36}$`));
      expect(logger.at('error')).toEqual([expect.stringContaining(`key ${String(left)}`)]);
    });
  });
});

import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { putInTrash } from '../testing/documents.js';
import { errno, FaultyStorage } from '../testing/faulty-storage.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

describe('POST /api/v1/documents/{id}/versions/{number}/restore when storage fails or races', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let storage: FaultyStorage;
  const logger = new RecordingLogger();
  /** A document at v3, every version a different PDF. */
  let id: string;
  /** The stored files of its three versions. */
  let keys: string[];

  beforeAll(async () => {
    harness = await startUploadHarness({
      logger,
      makeStorage: (folder) => (storage = new FaultyStorage(folder)),
    });
  });

  beforeEach(async () => {
    storage.heal();
    await harness.reset();
    const upload = await harness.upload([filePart('Plan.pdf', realPdf(1000))]);
    id = String(upload.body.id);
    for (const size of [2000, 3000]) {
      const added = await harness.addVersion(id, [filePart('plan.pdf', realPdf(size))]);
      expect(added.status).toBe(201);
    }
    keys = await harness.storedKeys();
    logger.entries.length = 0;
  });

  afterAll(async () => {
    storage.heal();
    await harness.stop();
  });

  /** The document's versions as numbers, each with the one it was restored from. */
  const versions = () =>
    harness.sql(
      'select version_number as number, restored_from as "restoredFrom" from document_versions order by version_number',
    );

  /** No version was added, and no copy was left in storage. */
  async function nothingAdded(): Promise<void> {
    expect(await versions()).toHaveLength(3);
    expect(await harness.storedKeys()).toEqual(keys);
  }

  /** The one error the api logged, which names the document and the version. */
  function loggedFor(number: number): string {
    const [line] = logger.at('error');
    expect(line).toContain(id);
    expect(line).toContain(`version ${String(number)}`);
    return String(line);
  }

  it("answers 500 document_file_missing when the version's file is gone from storage", async () => {
    const [v1] = await harness.sql(
      'select storage_key from document_versions where version_number = 1',
    );
    await rm(join(harness.storageFolder, String(v1?.storage_key)));
    keys = await harness.storedKeys();

    const response = await harness.restoreVersion(id, 1);

    expect(response.status).toBe(500);
    expect(response.body.code).toBe('document_file_missing');
    loggedFor(1);
    await nothingAdded();
  });

  it("answers 500 internal_error when storage can't be reached, keeping the details in the log", async () => {
    storage.downloadFailure = new Error('connect ECONNREFUSED 10.0.0.5:3900 (/srv/storage/secret)');

    const response = await harness.restoreVersion(id, 1);

    expect(response.status).toBe(500);
    expect(response.body.code).toBe('internal_error');
    expect(JSON.stringify(response.body)).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|secret/);
    expect(loggedFor(1)).toContain('ECONNREFUSED');
    await nothingAdded();
  });

  it.each(['shorter', 'altered'] as const)(
    'answers 500 internal_error and deletes a damaged (%s) copy',
    async (damage) => {
      storage.uploadDamage = damage;

      const response = await harness.restoreVersion(id, 2);

      expect(response.status).toBe(500);
      expect(response.body.code).toBe('internal_error');
      expect(loggedFor(2)).toContain('damaged');
      await nothingAdded();
    },
  );

  it('answers 500 internal_error when saving the copy fails partway, leaving nothing', async () => {
    storage.uploadBreaksPartway = true;

    const response = await harness.restoreVersion(id, 1);

    expect(response.status).toBe(500);
    expect(response.body.code).toBe('internal_error');
    loggedFor(1);
    await nothingAdded();
    expect(await harness.tempFiles()).toEqual([]);
  });

  it('answers 507 storage_full when storage is out of space', async () => {
    storage.uploadFailure = errno('ENOSPC');

    const response = await harness.restoreVersion(id, 1);

    expect(response.status).toBe(507);
    expect(response.body.code).toBe('storage_full');
    await nothingAdded();
  });

  it('answers 404 document_not_found and deletes the copy when the document goes to the trash meanwhile', async () => {
    storage.pause();
    const restoring = harness.restoreVersion(id, 1);
    const [held] = await storage.held(1);
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-01-01');
    held?.release();

    const response = await restoring;

    expect(response.status).toBe(404);
    expect(response.body.code).toBe('document_not_found');
    await nothingAdded();
  });

  it('numbers two restores running at once in the order they finish', async () => {
    storage.pause();
    const first = harness.restoreVersion(id, 1);
    await storage.held(1);
    const second = harness.restoreVersion(id, 2);
    const [heldFirst, heldSecond] = await storage.held(2);

    heldSecond?.release();
    expect((await second).body).toMatchObject({ versionNumber: 4 });
    heldFirst?.release();
    expect((await first).body).toMatchObject({ versionNumber: 5 });

    expect(await versions()).toEqual([
      { number: 1, restoredFrom: null },
      { number: 2, restoredFrom: null },
      { number: 3, restoredFrom: null },
      { number: 4, restoredFrom: 2 },
      { number: 5, restoredFrom: 1 },
    ]);
  });

  it('saves a restore and a new version uploaded at the same moment', async () => {
    storage.pause();
    const restoring = harness.restoreVersion(id, 1);
    const adding = harness.addVersion(id, [filePart('plan.pdf', realPdf(4000))]);
    for (const held of await storage.held(2)) held.release();

    const [restored, added] = await Promise.all([restoring, adding]);

    expect(restored.status).toBe(201);
    expect(added.status).toBe(201);
    const numbers = [restored.body.versionNumber, added.body.versionNumber];
    expect(numbers.sort()).toEqual([4, 5]);
    const rows = await versions();
    expect(rows.find((row) => row.number === restored.body.versionNumber)).toEqual({
      number: restored.body.versionNumber,
      restoredFrom: 1,
    });
    expect(rows.find((row) => row.number === added.body.versionNumber)?.restoredFrom).toBeNull();
  });
});
